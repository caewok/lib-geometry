/* globals
CONFIG,
foundry,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

// Geometry
import { PlaceableGeometry } from "./PlaceableGeometry.js";
import { QuadPrimitive, TexturedQuadPrimitive } from "./InstancedGeometricPrimitive.js";
import { PlanarPolygonPrimitive } from "./ModelGeometricPrimitive.js";


// LibGeometry
import { GEOMETRY_LIB_ID } from "../const.js";
import { Point3d } from "../3d/Point3d.js";
import { Segment } from "../Segment.js";
import { Polygon3d, Polygons3d } from "../3d/Polygon3d.js";
import { AABB3d } from "../3d/AABB3d.js";
import { mix } from "../mixwith.js";

import { GeometrySubclassMixin } from "./TokenGeometry.js";

/*
const TRACKER_TYPES = {
  position2d: [
    "x",
    "y",
    "texture.anchorX",
    "texture.anchorY",
  ],
  elevation: ["elevation"],
  scale: [
    "width",
    "height",
    "texture.scaleX",
    "texture.scaleY",
  ],
  rotation: [
    "rotation",
    "texture.rotation",
  ],

  texture: [
    "texture.alphaThreshold",
    "texture.src",
    "texture.fit",
    "texture.fill",
    "texture.offsetX",
    "texture.offsetY",
  ],
  level: [
    "levels",
  ],
  flags: [
    "flags.tokenvisibility.tileAlphaShape",
  ],
};
*/

/**
 * NOTE: TileDocumentCalculationsMixin
 * Mostly static methods used to calculate values from the placeable document.
 */
const TileDocumentCalculationsMixin = superclass => class extends superclass {
  /** @type {string} */
  static PLACEABLE_NAME = "Tile";

  /** @type {string} */
  static LAYER = "tiles";

  /** @type {number} */
  get alphaThreshold() { return this.constructor.alphaThreshold(this.placeableDocument); }

  get tile() { return this.placeableDocument.object; }

  get pixelCache() { return this.constructor.cacheManager.pixelCacheForDocument(this.placeableDocument); }

  static get cacheManager() { return CONFIG[GEOMETRY_LIB_ID].tilePixelCache; }

  // AABB required for Quadtree.
  aabb = new AABB3d();

  // ----- NOTE: Opacity and Levels ----- //

  /**
   * How opaque is this geometry?
   * @param {CONST.WALL_RESTRICTION_TYPES} type
   * @param {object} ctx
   * @returns {number} Value between 1 (opaque) and 0 (transparent)
   */
  opacity(type = "sight", ctx) {
    const placeableD = this.placeableDocument;
    if ( type === "light" && !placeableD.restrictions.light ) return 0;
    return super.opacity(type, ctx);
  }

  /**
   * Determine the tile rotation.
   * @param {TileDocument} tileD
   * @returns {Point3d}    Rotation, in radians, along the z axis.
   */
  static tileRotation(tileD) {
    return Point3d.tmp.set(0, 0, Math.toRadians(tileD.rotation || 0));
  }

  /**
   * Determine the center of the tile, in pixel units.
   * @param {TileDocument} tileD
   * @returns {Point3d}
   */
  static tileCenter(tileD) {
    const { x, y, width, height, texture, elevationZ } = tileD;
    const anchorX = texture?.anchorX ?? 0.5;
    const anchorY = texture?.anchorY ?? 0.5;

    // Offset from the anchor to the center, in the unrotated tile.
    const dx = width * (0.5 - anchorX);
    const dy = height * (0.5 - anchorY);

    // Apply the rotation.
    const radians = Math.toRadians(tileD.rotation || 0);
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    return Point3d.tmp.set(
      x + (dx * cos) - (dy * sin),
      y + (dx * sin) + (dy * cos),
      elevationZ,
    );
  }

  /**
   * Determine the tile 3d dimensions, in pixel units.
   * @param {TileDocument} tileD
   * @returns {Point3d} x: width, y: height, z: zHeight
   */
  static tileDimensions(tileD) { return Point3d.tmp.set(tileD.width, tileD.height, 1); }

  /**
   * Get the source for a tile document.
   * @param {TileDocument} tileD
   * @returns {string} The url.
   */
  static textureSource(tileD) { return tileD.texture.src; }

  static alphaThreshold(tileD) { return tileD.texture.alphaThreshold || 0; }

  /**
   * Finite elevation of a tile.
   * @param {PlaceableDocument} placeableD
   * @returns {number}
   */
  get elevationZ() {
    return this.placeableDocument.elevationZ; // Tiles are always finite elevation.
  }
}

// NOTE: TileSubGeometry
export class TileSubGeometry extends mix(PlaceableGeometry).with(TileDocumentCalculationsMixin) {

  static UPDATE_KEY_MAP = new Map([
    ...super.UPDATE_KEY_MAP,
    ["x", "position"],
    ["y", "position"],
    ["texture.anchorX", "position"],
    ["texture.anchorY", "position"],
    ["elevation", "position"],

    ["width", "scale"],
    ["height", "scale"],
    ["texture.scaleX", "scale"],
    ["texture.scaleY", "scale"],

    ["rotation", "rotation"],
    ["texture.rotation", "rotation"],
  ]);

  get shape() { return this.shapes[0]; } // Tiles currently always only using a single shape.

  /**
   * Replace the current shape. Tiles are flat surfaces that block from both sides.
   * @param {GeometricPrimitive} shape
   */
  _setShape(shape) {
    this.shapes.forEach(s => s.destroy());
    this.shapes.length = 0;
    shape.direction = shape.constructor.CULL_FACES.DOUBLE;
    this.shapes.push(shape);
  }

  /**
   * Replace the shapes and position the new ones.
   * createShapes does not set the model matrix; initialize() relies on syncTransforms for that.
   */
  _rebuildShapes() {
    this.createShapes();
    this._updateTransforms();
  }

  _cacheReady;

  initialize() {
    super.initialize();
    this._syncWhenCached(); // Async.
  }

  /**
   * Load the pixel cache, then update the geometry to match it.
   */
  async _syncWhenCached() {
    const ready = this.constructor.cacheManager.cacheDocument(this.placeableDocument);
    this._cacheReady = ready;
    try {
      await ready;
    } catch ( err ) {
      console.error(`${this.constructor.name}|Texture failed to load for ${this.placeableDocument.uuid}`, err);
      return;
    }
    if ( ready !== this._cacheReady || !this.shapes.length ) return; // Superseded or destroyed.
    this._onCacheReady();
  }

  /**
   * Reposition the shapes and recalculate the AABB using the loaded cache.
   */
  _onCacheReady() {
    this.syncTransforms(); // Also increments updateCount.
    this.calculateAABB();
  }

  createShapes() {
    const shape = new TexturedQuadPrimitive(this.placeableId);
    shape.textureURL = this.constructor.textureSource(this.placeableDocument);
    this._setShape(shape);
  }

  // ----- NOTE: Update ----- //

  _update(opts) {
    // No changes required if properties (texture) is updated. But see mixin classes.

    // No changes required if level is updated.

    const flags = this.activeUpdates;
    if ( flags.has("position")
      || flags.has("rotation")
      || flags.has("scale") ) this._updateTransforms();
    super._update(opts);
  }

  _updateShapePosition() {
    const ctr = this.constructor.tileCenter(this.placeableDocument);
    this.shape.setPosition(ctr);
  }

  _updateShapeRotation() {
    const angles = this.constructor.tileRotation(this.placeableDocument);
    this.shape.setRotation(angles);
  }

  _updateShapeScale() {
    const dims = this.constructor.tileDimensions(this.placeableDocument);
    this.shape.setScale(dims);
  }

  _updateTransforms() {
    this._updateShapePosition();
    this._updateShapeRotation();
    this._updateShapeScale();
  }

  // ----- NOTE: Faces ---- //

  /**
   * Determine where a ray hits this object in 3d.
   * Stops at the first hit for a triangle facing the correct direction.
   * Ignores intersections behind the ray.
   * @param {Point3d} rayOrigin
   * @param {Point3d} rayDirection
   * @param {object} [opts]
   * @param {number} [opts.minT=0]        Ignore hits earlier in the segment than this (multiple of rayDirection)
   * @param {number} [opts.maxT=1]        Ignore hits later in the segment than this (multiple of rayDirection)
   * @returns {number|null} The distance along the ray, as a multiple of rayDirection
   */
  rayIntersection(rayOrigin, rayDirection, { alphaThreshold, ...opts } = {}) {
    const t = super.rayIntersection(rayOrigin, rayDirection, opts);
    if ( t === null ) return null;

    // Hits the tile border; does it hit a solid pixel?
    const pixelCache = this.pixelCache;
    alphaThreshold ??= this.alphaThreshold;
    if ( !(alphaThreshold && pixelCache) ) return t;

    // Threshold test at the intersection point.
    const pxThreshold = 255 * (alphaThreshold ?? this.alphaThreshold);
    using projPt = Point3d.tmp;
    rayOrigin.add(rayDirection.multiplyScalar(t, projPt), projPt);
    const px = pixelCache.pixelAtCanvas(projPt.x, projPt.y);
    if ( px > pxThreshold ) return t;
    return null;
  }

  intersectsRay(rayOrigin, rayDirection, opts) {
    return this.rayIntersection(rayOrigin, rayDirection, opts) !== null;
  }
}

export class TileFullGeometry extends TileSubGeometry {

  /**
   * Create an id used for the model matrix tracking.
   * @type {string}
   */
  get placeableId() { return `${super.placeableId}_full`; }
}

export class TileBoundingRectGeometry extends TileSubGeometry {

  static UPDATE_KEY_MAP = new Map([
    ...super.UPDATE_KEY_MAP,
    ["texture.alphaThreshold", "texture"],
    ["texture.src", "texture"],
    ["texture.fit", "texture"],
    ["texture.fill", "texture"],
    ["texture.offsetX", "texture"],
    ["texture.offsetY", "texture"],
    ["flags.tokenvisibility.tileAlphaShape", "texture"],
  ]);

  /**
   * Create an id used for the model matrix tracking.
   * @type {string}
   */
  get placeableId() { return `${super.placeableId}_boundingRect`; }

  /** @type {PIXI.Polygon|PIXI.Rectangle} */
  get _boundingRect() {
    const cache = this.pixelCache;
    if ( !cache ) return this.placeableDocument.shape.bounds;
    return cache.getThresholdCanvasBoundingBox(this.alphaThreshold);
  }

  createShapes() {
    this._setShape(new QuadPrimitive(this.placeableId));
  }

  _updateTransforms() {
    const cache = this.pixelCache;
    const threshold = this.alphaThreshold;

    // No cache yet, or nothing opaque: use the full tile.
    if ( !cache?.getThresholdLocalBoundingBox(threshold).width ) return super._updateTransforms();

    const box = cache.getThresholdCanvasBoundingBox(threshold);
    let x, y, width, height;
    let rotation = 0;
    if ( box.is("PIXI.Rectangle") ) {
      ({ width, height } = box);
      x = box.x + (width / 2);
      y = box.y + (height / 2);
    } else {
      const [ax, ay, bx, by, cx, cy] = box.points; // TL, TR, BR
      x = (ax + cx) / 2;
      y = (ay + cy) / 2;
      width = Math.hypot(bx - ax, by - ay);
      height = Math.hypot(cx - bx, cy - by);
      rotation = Math.atan2(by - ay, bx - ax);
    }
    this.shape.setPosition({ x, y, z: this.elevationZ });
    this.shape.setRotation(Point3d.tmp.set(0, 0, rotation));
    this.shape.setScale(Point3d.tmp.set(width, height, 1));
  }

  _update(opts) {
    const flags = this.activeUpdates;
    if ( ["position", "rotation", "scale", "texture"].some(f => flags.has(f)) ) this._updateTransforms();
    if ( flags.has("texture") ) this._syncWhenCached();
    PlaceableGeometry.prototype._update.call(this, opts); // Skip super._update.
  }
}

export class TileBoundingPolygonGeometry extends TileSubGeometry {

  static UPDATE_KEY_MAP = new Map([
    ...super.UPDATE_KEY_MAP,
    ["texture.alphaThreshold", "texture"],
    ["texture.src", "texture"],
    ["texture.fit", "texture"],
    ["texture.fill", "texture"],
    ["texture.offsetX", "texture"],
    ["texture.offsetY", "texture"],
    ["flags.tokenvisibility.tileAlphaShape", "texture"],
  ]);

  /**
   * Create an id used for the model matrix tracking.
   * @type {string}
   */
  get placeableId() { return `${super.placeableId}_boundingPolygon`; }

  /** @type {PIXI.Polygon} */
  get _boundingPolygon() {
    const cache = this.pixelCache;
    if ( !cache ) return this.placeableDocument.shape.bounds;
    return cache.getThresholdCanvasBoundingPolygon(this.alphaThreshold);
  }

  createShapes() {
    const cache = this.pixelCache;
    if ( !cache ) return super.createShapes();

    const poly = this._boundingPolygon;
    const elevationZ = this.elevationZ;
    const poly3d = Polygon3d.fromPolygon(poly, { elevationZ });
    const opts = {
      center: this.constructor.tileCenter(this.placeableDocument),
      dims: this.constructor.tileDimensions(this.placeableDocument),
      angles: this.constructor.tileRotation(this.placeableDocument),
    };
    const shape = PlanarPolygonPrimitive.fromPolygon3d(this.placeableId, poly3d, opts)
    poly3d.release();
    this._setShape(shape);
  }

  _onCacheReady() {
    this.createShapes();
    super._onCacheReady(); // Positions the new shape and updates the AABB.
  }

  _update() {
    const textureChanged = this.activeUpdates.has("texture");
    if ( textureChanged ) this._rebuildShapes();
    super._update();
    if ( textureChanged ) this._syncWhenCached();
  }
}

export class TilePolygonsGeometry extends TileFullGeometry {

  static UPDATE_KEY_MAP = new Map([
    ...super.UPDATE_KEY_MAP,
    ["texture.alphaThreshold", "texture"],
    ["texture.src", "texture"],
    ["texture.fit", "texture"],
    ["texture.fill", "texture"],
    ["texture.offsetX", "texture"],
    ["texture.offsetY", "texture"],
    ["flags.tokenvisibility.tileAlphaShape", "texture"],
  ]);

  /**
   * Create an id used for the model matrix tracking.
   * @type {string}
   */
  get placeableId() { return `${super.placeableId}_polygons`; }

  /** @type {PIXI.Polygon[]} */
  get _polygons() {
    const cache = this.pixelCache;
    if ( !cache ) return [this.placeableDocument.shape.bounds];
    const polys = cache.getCanvasAlphaISOBands(this.alphaThreshold);
    polys.forEach(poly => poly.clean());
    return polys;
  }

  createShapes() {
    const cache = this.pixelCache;
    if ( !cache ) return super.createShapes();

    const polys = this._polygons;
    if ( !polys ) return super.createShapes();

    const elevationZ = this.elevationZ;
    const polys3d = Polygons3d.fromPolygons(polys, { elevationZ });
    const opts = {
      center: this.constructor.tileCenter(this.placeableDocument),
      dims: this.constructor.tileDimensions(this.placeableDocument),
      angles: this.constructor.tileRotation(this.placeableDocument),
    };
    const shape = PlanarPolygonPrimitive.fromPolygon3d(`${this.placeableId}_alphaThresholdPolygons`, polys3d, opts);
    polys3d.release();
    this._setShape(shape);
  }

  _onCacheReady() {
    this.createShapes();
    super._onCacheReady(); // Positions the new shape and updates the AABB.
  }

  _update() {
    const textureChanged = this.activeUpdates.has("texture");
    if ( textureChanged ) this._rebuildShapes();
    super._update();
    if ( textureChanged ) this._syncWhenCached();
  }
}

export class TileTrianglesGeometry extends TileSubGeometry {

  static UPDATE_KEY_MAP = new Map([
    ...super.UPDATE_KEY_MAP,
    ["texture.alphaThreshold", "texture"],
    ["texture.src", "texture"],
    ["texture.fit", "texture"],
    ["texture.fill", "texture"],
    ["texture.offsetX", "texture"],
    ["texture.offsetY", "texture"],
    ["flags.tokenvisibility.tileAlphaShape", "texture"],
  ]);

  /**
   * Create an id used for the model matrix tracking.
   * @type {string}
   */
  get placeableId() { return `${super.placeableId}_triangles`; }

  /** @type {PIXI.Polygon[]} */
  get _polygons() {
    const cache = this.pixelCache;
    if ( !cache ) return [this.placeableDocument.shape.bounds];
    const polys = cache.getCanvasAlphaISOBands(this.alphaThreshold);
    polys.forEach(poly => poly.clean());
    return polys;
  }

  createShapes() {
    if ( !this.pixelCache ) return super.createShapes();
    const polys = this._polygons;
    if ( !polys?.length ) return super.createShapes();

    const tris = this.constructor._triangulate(polys, this.elevationZ);
    if ( !tris.polygons.length ) return super.createShapes();

    const tileD = this.placeableDocument;
    const shape = PlanarPolygonPrimitive.fromPolygon3d(this.placeableId, tris, {
      center: this.constructor.tileCenter(tileD),
      dims: this.constructor.tileDimensions(tileD),
      angles: this.constructor.tileRotation(tileD),
    });
    tris.release(); // The prototype faces are transformed copies.

    this._setShape(shape);
  }

  /**
   * Triangulate alpha-band polygons, keeping each solid with its own holes.
   * @param {PIXI.Polygon[]} polys
   * @param {number} elevationZ
   * @returns {Polygons3d} One Triangle3d per entry
   */
  static _triangulate(polys, elevationZ) {
    const holeIndices = new Set();
    polys.forEach((poly, i) => { if ( !poly.isPositive ) holeIndices.add(i); });

    const out = new Polygons3d();
    for ( const island of Polygons3d.buildIslands(polys, holeIndices) ) {
      const rings = [island.solidIndex, ...island.holeIndices]
        .map(i => Polygon3d.fromPolygon(polys[i], { elevationZ }));
      const source = Polygons3d.from3dPolygons(rings);

      // Skip a solid that collapsed to a line or point when cleaned.
      if ( rings[0].points.length > 2 ) {
        for ( const tri of source.triangulate().polygons ) {
          const area2 = foundry.utils.orient2dFast(tri.a, tri.b, tri.c);
          if ( area2.almostEqual(0, 1e-06) ) tri.release();
          else out.polygons.push(tri);
        }
      }
      source.release();
    }
    return out;
  }

  _onCacheReady() {
    this.createShapes();
    super._onCacheReady(); // Positions the new shape and updates the AABB.
  }

  _update() {
    const textureChanged = this.activeUpdates.has("texture");
    if ( textureChanged ) this._rebuildShapes();
    super._update();
    if ( textureChanged ) this._syncWhenCached();
  }
}

export class TileGeometry extends mix(Object).with(GeometrySubclassMixin, TileDocumentCalculationsMixin) {

  static SUBCLASSES = {
    full: TileFullGeometry,
    boundingRect: TileBoundingRectGeometry,
    boundingPolygon: TileBoundingPolygonGeometry,
    polygons: TilePolygonsGeometry,
    triangles: TileTrianglesGeometry,
  };

  calculateAABB() {
    super.calculateAABB();
    AABB3d.fromTileDocument(this.placeableDocument, this.aabb);
  }

  #calculatedSubtype = "";

  get ignore() { return this.full; }

  get calculated() {
    return this[this.#calculatedSubtype
        || this.constructor.estimateTileShape(this.placeableDocument)];
  }

  /** @type {TileSubGeometry} */
  get boundarySubtype() { return this.full; }

  _update() {
    // TODO: Is there an easy way to limit when this is called? Note that _updateFlags are not in this class.
    this.#calculatedSubtype = this.constructor.estimateTileShape(this.placeableDocument);
    return super._update();
  }

  /**
   * Estimate which tile shape is required to best represent this tile.
   * Compares the 2d shapes generated by the border, alpha border, alpha polygon border, and polygons.
   * @param {tileD}
   * @returns {string} SUBCLASSES key
   */
  static estimateTileShape(tileD) {
    const cache = this.cacheManager.pixelCacheForDocument(tileD);
    if ( !cache ) return "full";

    const alphaThreshold = this.alphaThreshold(tileD);
    const polygons = cache.getCanvasAlphaISOBands(alphaThreshold);
    polygons.forEach(poly => poly.clean());

    if ( polygons.length > 1 ) return "polygons";

    const rectBorder = cache.getThresholdCanvasBoundingBox(alphaThreshold);
    const polyBorder = cache.getThresholdCanvasBoundingPolygon(alphaThreshold);
    const rArea = rectBorder.area;
    const pArea = polyBorder.area;
    if ( !pArea.almostEqual(rArea, 1) ) return "boundingPolygon";

    const fullBorder = cache.getThresholdCanvasBoundingBox(0);
    const fArea = fullBorder.area;
    if ( rArea.almostEqual(fArea, 1) ) return "full";
    return "boundingRect";
  }
}
