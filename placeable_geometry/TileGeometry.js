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

    // Shift TL by the difference between the center (0.5) and the anchor position.
    return Point3d.tmp.set(
      x + (width * (0.5 - anchorX)),
      y + (height * (0.5 - anchorY)),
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

  initialize() {
    this.constructor.cacheManager.cacheDocument(this.placeableDocument); // Async.
    super.initialize();
  }

  createShapes() {
    this.shapes.forEach(shape => shape.destroy());
    this.shapes.length = 1;
    this.shapes[0] = new TexturedQuadPrimitive(this.placeableId);
    this.shapes[0].direction = TexturedQuadPrimitive.CULL_FACES.DOUBLE; // Tiles block on both sides.
    this.shapes[0].textureURL = this.constructor.textureSource(this.placeableDocument);
  }

  // ----- NOTE: Update ----- //

  _update(opts) {
    // No changes required if properties (texture) is updated. But see mixin classes.

    // No changes required if level is updated.

    if ( this.activeUpdates.has("position") ) this._updateShapePosition();

    if ( this.activeUpdates.has("rotation") ) this._updateShapeRotation();

    if ( this.activeUpdates.has("scale") ) this._updateShapeScale();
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
    this.shapes.forEach(shape => shape.destroy());
    this.shapes.length = 0;
    const shape = new QuadPrimitive(this.placeableId);
    this.shapes.push(shape);
  }

  _update(opts) {
    if ( this.activeUpdates.has("texture") ) this.createShapes();

    const rectOrPoly = this._boundingRect;

    if ( this.activeUpdates.has("position") ) {
      const ctr = rectOrPoly.center;
      this.shape.setPosition({ x: ctr.x, y: ctr.y, z: this.elevationZ });
    }

    if ( this.activeUpdates.has("rotation") || this.activeUpdates.has("scale") ) {
      using dims = Point3d.tmp;
      using angles = Point3d.tmp;

      if ( rectOrPoly.is("PIXI.Rectangle") ) {
        angles.set(0, 0, 0);
        dims.set(rectOrPoly.width, rectOrPoly.height, 1)
      } else {
        // Determine the rotation angle of the box.
        const iter = rectOrPoly.iteratePoints();
        const a = iter.next().value;
        const b = iter.next().value;
        const c = iter.next().value;
        using s0 = new Segment(a, b);
        using s1 = new Segment(b, c);
        angles.set(0, 0, s0.angleXY );
        dims.set(s0.length, s1.length, 1 );
      }
      this.shape.setRotation(angles);
      this.shape.setScale(dims);
    }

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

    this.shapes.forEach(shape => shape.destroy());
    this.shapes.length = 0;

    const poly = this._boundingPolygon;
    const elevationZ = this.elevationZ;
    const poly3d = Polygon3d.fromPolygon(poly, { elevationZ });
    const opts = {
      center: this.constructor.tileCenter(this.placeableDocument),
      dims: this.constructor.tileDimensions(this.placeableDocument),
      angles: this.constructor.tileRotation(this.placeableDocument),
    };
    const shape = PlanarPolygonPrimitive.fromPolygon3d(this.placeableId, poly3d, opts)
    this.shapes.push(shape);
  }

  _update() {
    if ( this.activeUpdates.has("texture") ) this.createShapes();
    super._update();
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

    this.shapes.forEach(shape => shape.destroy());
    this.shapes.length = 0;

    const elevationZ = this.elevationZ;
    const polys3d = Polygons3d.fromPolygons(polys, { elevationZ });
    const opts = {
      center: this.constructor.tileCenter(this.placeableDocument),
      dims: this.constructor.tileDimensions(this.placeableDocument),
      angles: this.constructor.tileRotation(this.placeableDocument),
    };
    const shape = PlanarPolygonPrimitive.fromPolygon3d(`${this.placeableId}_alphaThresholdPolygons`, polys3d, opts);
    this.shapes.push(shape);
  }

  _update() {
    if ( this.activeUpdates.has("texture") ) this.createShapes();
    super._update();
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

    this.shapes.forEach(shape => shape.destroy());
    this.shapes.length = 0;

    const tileD = this.placeableDocument;
    const shape = PlanarPolygonPrimitive.fromPolygon3d(this.placeableId, tris, {
      center: this.constructor.tileCenter(tileD),
      dims: this.constructor.tileDimensions(tileD),
      angles: this.constructor.tileRotation(tileD),
    });
    tris.release(); // The prototype faces are transformed copies.
    shape.direction = PlanarPolygonPrimitive.CULL_FACES.DOUBLE;
    this.shapes.push(shape);
    this._updateTransforms(); // A texture-only update won't otherwise position the new shape.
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

  _update() {
    if ( this.activeUpdates.has("texture") ) this.createShapes();
    super._update();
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

  #calculatedSubtype = "full";

  get ignore() { return this.full; }

  get calculated() { return this[this.#calculatedSubtype]; }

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
