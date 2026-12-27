/* globals
canvas,
CONST,
PIXI,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { GeometricPrimitive } from "./GeometricPrimitive.js";
import { MatrixFloat32 } from "../Matrix.js";
import { isAxisAlignedRectangle } from "../util.js";
import { Point3d } from "../3d/Point3d.js";
import { getHexagonalShape } from "../placeable_vertices/BasicVertices.js";
import { Polygon3d, Quad3d, Ellipse3d, Circle3d } from "../3d/Polygon3d.js";
import { Sphere } from "../3d/Sphere.js";
import { HorizontalQuadVertices } from "../placeable_vertices/BasicVertices.js";
import { CutawayPolygon } from "../CutawayPolygon.js";
import { VertexObject } from "../placeable_vertices/VertexObject.js";
import { AABB3d } from "../3d/AABB3d.js";

/** @type {Matrix<4,4>} */
const IDENTITY_MATRIX = MatrixFloat32.identity(4, 4);
Object.freeze(IDENTITY_MATRIX);

// All CCW because default GPU test is counter-clockwise

const QUADS = {
  up: Quad3d.from4Points(
    Point3d.tmp.set(-0.5, -0.5, 0),
    Point3d.tmp.set(-0.5, 0.5, 0),
    Point3d.tmp.set(0.5, 0.5, 0),
    Point3d.tmp.set(0.5, -0.5, 0),
  ),
  down: Quad3d.from4Points(
    Point3d.tmp.set(0.5, -0.5, 0),
    Point3d.tmp.set(0.5, 0.5, 0),
    Point3d.tmp.set(-0.5, 0.5, 0),
    Point3d.tmp.set(-0.5, -0.5, 0),
  ),
  south: Quad3d.from4Points( // E.g., wall facing south.
    Point3d.tmp.set(-0.5, 0, 0.5),
    Point3d.tmp.set(-0.5, 0, -0.5),
    Point3d.tmp.set(0.5, 0, -0.5),
    Point3d.tmp.set(0.5, 0, 0.5),
  ),
  north: Quad3d.from4Points(
    Point3d.tmp.set(0.5, 0, 0.5),
    Point3d.tmp.set(0.5, 0, -0.5),
    Point3d.tmp.set(-0.5, 0, -0.5),
    Point3d.tmp.set(-0.5, 0, 0.5),
  ),
  west: Quad3d.from4Points( // E.g., wall facing west.
    Point3d.tmp.set(0, -0.5, 0.5),
    Point3d.tmp.set(0, -0.5, -0.5),
    Point3d.tmp.set(0, 0.5, -0.5),
    Point3d.tmp.set(0, 0.5, 0.5),
  ),
  east: Quad3d.from4Points(
    Point3d.tmp.set(0, 0.5, 0.5),
    Point3d.tmp.set(0, 0.5, -0.5),
    Point3d.tmp.set(0, -0.5, -0.5),
    Point3d.tmp.set(0, -0.5, 0.5),
  ),
};

export class InstancedGeometricPrimitive extends GeometricPrimitive {

  /** @type {string} */
  static TYPE = "InstancedGeometricPrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  constructor(id) {
    super(id);
    delete this.prototypeFaces;
    delete this.prototypeAABB;
  }

  // ----- NOTE: FACES ----- //

  get prototypeFaces() { return this.constructor.prototypeFaces; }

  get prototypeAABB() { return this.constructor.prototypeAABB; }

  // ----- NOTE: Vertices ----- //

  /**
   * Instanced primitives share a static instanceVO, just like they share static prototype faces.
   * @type {VertexObject}
   */
  static _instanceVO;

  static _reversedInstanceVO;

  static get instanceVO() { return (this._instanceVO ??= this.generateInstanceVertices()); }

  get instanceVO() { return this.reversed ? this.constructor.reversedInstanceVO : this.constructor.instanceVO; }

  static generateInstanceVertices() {
    const vo = new VertexObject();
    this.generateVerticesForFaces(this.prototypeFaces, vo);
    return vo;
  }

  static _generateReversedVO(faces) { // Not #private so subclasses can access.
    const reversed = faces.map(face => face.clone().reverseOrientation());
    const vo = this.generateVerticesForFaces(reversed);
    reversed.forEach(face => face.release());
    return vo;
  }

  static get reversedInstanceVO() {
    if ( !(Object.hasOwn(this, "_reversedInstanceVO")
      && this._reversedInstanceVO) ) this._reversedInstanceVO = this._generateReversedVO(this.prototypeFaces);
    return this._reversedInstanceVO;
  }

}

/**
 * Single quad.
 * The prototype faces directly up and is centered at the XY origin.
 */
export class QuadPrimitive extends InstancedGeometricPrimitive {

  /** @type {string} */
  static TYPE = "QuadPrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  /** @type {boolean} */
  static IS_CLOSED = false;

  /** @type {Polygon3d} */
  static prototypeFaces = [QUADS.up.clone()];

  static prototypeAABB = AABB3d.fromPolygon3d(QUADS.up);

  static _instanceVO;

  /**
   * Slice this 3d shape with a vertical plane, returning 2d cross-section(s).
   * @param {PIXI.Point} start     Starting point of the slice on the XY plane
   * @param {PIXI.Point} end        Ending point of the slice on the XY plane
   * @returns {CutawayPolygon[]}
   */
  verticalSlice(start, end, { thickness = 1 } = {}) {
    if ( start.almostEqual(end) ) return [];
    if ( !this.aabb.overlapsSegment(start, end, ["x", "y"]) ) return [];

    // If this object is rotated such that the top face is not parallel to XY, cutawayBasicShape will fail.
    const rot = this.modelMatrix.rotation;
    if ( rot.x || rot.y ) return super.verticalSlice(start, end);

    const top = this.faces[0];
    const poly = top.toPolygon2d();
    const topZ = top.points[0].z;
    const bottomZ = topZ - thickness;
    const opts = {
      topElevationFn: () => topZ,
      bottomElevationFn: () => bottomZ,
    };
    const cutaways = poly.cutaway(start, end, opts);

    // Reverse orientation if the shape is a hole. Cutaway holes are isPositive === true.
    const isHole = this.isHole;
    cutaways.forEach(poly => {
      if ( poly.isPositive ^ isHole ) poly.reverseOrientation();
    });
    return cutaways
  }

  /**
   * Validate that this quad faces the correct direction.
   * @returns {boolean} True if valid (tests pass).
   */
  validate() {
    return (this.prototypeFacesOutward() ^ this.isHole) && (this.facesOutward() ^ this.isHole);
  }

  prototypeFacesOutward() {
    // Should face up before any rotations.
    using ctr = Point3d.tmp.set(0, 0, 1);
    return this.prototypeFaces[0].isFacing(ctr);
  }

  facesOutward() {
    // Should face up before any rotations.
    using ctr = Point3d.tmp.set(0, 0, 1);
    this.modelMatrix.model.multiplyPoint3d(ctr, ctr);
    return this.faces[0].isFacing(ctr);
  }
}

/**
 * Helper class to deal with vertical walls.
 */
export class VerticalQuadPrimitive extends QuadPrimitive {

  /** @type {string} */
  static TYPE = "VerticalQuadPrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  // Does not define the modelMatrixTracker so will share parent's.

  static prototypeFaces = [QUADS.north.clone()];

  static _instanceVO;

  static prototypeAABB = AABB3d.fromPolygon3d(QUADS.north);

  setDims({ lengthXY, zHeight } = {}) {
    // For the horizontal quad (before rotation), length is the x-axis, height is z-axis.
    // Set y scale to 1 to avoid collapsing the matrix.
    using dims = Point3d.tmp.set(lengthXY, 1, zHeight);
    this.setScale(dims);
  }

  /**
   * Slice this 3d shape with a vertical plane, returning 2d cross-section(s).
   * @param {PIXI.Point} start     Starting point of the slice on the XY plane
   * @param {PIXI.Point} end        Ending point of the slice on the XY plane
   * @returns {CutawayPolygon[]}
   */
  verticalSlice(start, end) {
    if ( start.almostEqual(end) ) return [];
    if ( !this.aabb.overlapsSegment(start, end, ["x", "y"]) ) return [];

    // If this object is rotated such that the top face is not parallel to XY, cutawayBasicShape will fail.
    const rot = this.modelMatrix.rotation;
    if ( rot.x || rot.y ) return super.verticalSlice(start, end);

    // Draw the 2d top as a thin quad.
    // The 3d quad has 4 edges: 2 vertical and 2 horizontal.
    // Rely on fact that we know the points from QUAD.north.
    const face = this.faces[0];
    const a = face.points[0];
    const b = face.points[3];

    // Add/subtract half a pixel each way.
    using dir = b.subtract(a);
    using normal = PIXI.Point.tmp.set(-dir.y, dir.x);
    normal.normalize(normal).multiplyScalar(0.5, normal);
    using pt0 = a.subtract(normal);
    using pt1 = a.add(normal);
    using pt2 = b.add(normal);
    using pt3 = b.subtract(normal);

    const poly = new PIXI.Polygon(pt0, pt1, pt2, pt3);
    const topZ = face.points[0].z;
    const bottomZ = face.points[1].z;

    const opts = {
      topElevationFn: () => topZ,
      bottomElevationFn: () => bottomZ,
    };
    const cutaways = poly.cutaway(start, end, opts);

    // Reverse orientation if the shape is a hole. Cutaway holes are isPositive === true.
    const isHole = this.isHole;
    cutaways.forEach(poly => {
      if ( poly.isPositive ^ isHole ) poly.reverseOrientation();
    });
    return cutaways
  }

  prototypeFacesOutward() {
    // Should face north before any rotations.
    using ctr = Point3d.tmp.set(0, -1, 0);
    return this.prototypeFaces[0].isFacing(ctr);
  }

  facesOutward() {
    // Should face north before any rotations.
    using ctr = Point3d.tmp.set(0, -1, 0);
    this.modelMatrix.model.multiplyPoint3d(ctr, ctr);
    return this.faces[0].isFacing(ctr);
  }
}



/**
 * Quad that includes a texture. (E.g., for tiles)
 * Separate from QuadPrimitive b/c the instance includes UVs.
 */
export class TexturedQuadPrimitive extends QuadPrimitive {

  /** @type {string} */
  static TYPE = "TexturedQuadPrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  static TEXTURED = true;

  textureURL = "";

  alphaThreshold = 0.75;

  static _instanceVO;

  /**
   * Update instance vertices.
   * Default approach uses the prototype faces.
   */
  static generateInstanceVertices() {
    // Add vertices from faces.
    const vo = new VertexObject;
    vo.vertices = HorizontalQuadVertices.top;
    vo.hasNormals = true;
    vo.hasUVs = true;
    vo.condense(vo);
    return vo;
  }
}

/**
 * Shape that is equivalent to an extruded polygon, with defined sides, top, bottom.
 * Does not change the definitions upon rotation, but useful for FoundryVTT regions, etc.
 * Top and bottom faces are arrays for consistency with more complex objects, like hills or steps.
 */
class ExtrudedInstancePrimitive extends InstancedGeometricPrimitive {

  /** @type {string} */
  static TYPE = "ExtrudedInstancePrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  /** @type {Polygon3d[]} */
  get bottomFaces() { return this.faces.slice(0,1); }

  /** @type {Polygon3d[]} */
  get topFaces() { return this.faces.slice(1,2); }

  /** @type {Polygon3d[]} */
  get sideFaces() { return this.faces.slice(2);}

  get topZ() { return this.aabb.max.z; }

  get bottomZ() { return this.aabb.min.z; }

  /**
   * Get the 2d polygon canvas representation of this shape, usually based on the bottom shape.
   * Assumes no rotation around the x or y axis.
   * @returns {PIXI.Polygon} Polygon, or possibly other PIXI shape for subclasses.
   */
  toPIXIShape() { return this.bottomFaces[0].toPolygon2d(); }


  /**
   * Does this shape's XY dimensions potentially contain this canvas location?
   * Meant to be a relatively quick test. Should only reject if it is certain not to contain it.
   * @param {PIXI.Point} canvasLoc
   * @returns {boolean}
   */
  containsProjectedXY(canvasLoc) {
    return this.bottomFaces.some(f => f.containsProjectedXY(canvasLoc));
  }

  /**
   * Elevation at a canvas location, based on the top of the region at that point.
   * @param {PIXI.Point} canvasLoc          X,Y location in grid coordinates
   * @param {object} [opts]                 Options passed to child classes
   * @returns {number|null} Z-value in pixel units or null if not within the shape.
   */
  elevationAtCanvasLocation(canvasLoc, opts) {
    // Shoot ray straight down; test only top faces.
    using rayOrigin = Point3d.tmp.set(canvasLoc.x, canvasLoc.y, 1e10);
    using rayDirection = Point3d.tmp.set(0, 0, -1);
    const t = this.rayIntersection(rayOrigin, rayDirection, { faces: this.topFaces });
    using ix = Point3d.tmp;
    rayOrigin.add(rayDirection.multiplyScalar(t, ix), ix);
    return ix ? ix.z : null;
  }

  /**
   * Slice this 3d shape with a vertical plane, returning 2d cross-section(s).
   * @param {PIXI.Point} start     Starting point of the slice on the XY plane
   * @param {PIXI.Point} end        Ending point of the slice on the XY plane
   * @returns {CutawayPolygon[]}
   */
  verticalSlice(start, end) {
    if ( start.almostEqual(end) ) return [];
    if ( !this.aabb.overlapsSegment(start, end, ["x", "y"]) ) return [];

    // If this object is rotated such that the top face is not parallel to XY, cutawayBasicShape will fail.
    const rot = this.modelMatrix.rotation;
    if ( rot.x || rot.y ) return super.verticalSlice(start, end);

    // Because the bottom face is parallel to XY plane, we can just drop the Z axis.
    const { bottomFaces, topZ, bottomZ } = this;
    const poly = bottomFaces[0].toPolygon2d();
    const opts = {
      topElevationFn: () => topZ,
      bottomElevationFn: () => bottomZ,
    };
    const cutaways = poly.cutaway(start, end, opts);

    // Reverse orientation if the shape is a hole. Cutaway holes are isPositive === true.
    const isHole = this.isHole;
    cutaways.forEach(poly => {
      if ( poly.isPositive ^ isHole ) poly.reverseOrientation();
    });
    return cutaways
  }

  // ----- NOTE: Drawables ----- //

  /** @type {VertexObject} */
  static _sidesVO;

  /**
   * Shared VO for just the side walls of the prototype. Build lazily, once per concrete class.
   * @type {VertexObject}
   */
  static get sidesVO() {
    if ( !(Object.hasOwn(this, "_sidesVO") && this._sidesVO) ) { // Don't let a subclass pick up a parent's VO through static prototype chain.
      this._sidesVO = this.generateVerticesForFaces(this.prototypeFaces.slice(2));
    }
    return this._sidesVO;
  }

  static _reversedSidesVO;

  static get reversedSidesVO() {
    if ( !(Object.hasOwn(this, "_reversedSidesVO") && this._reversedSidesVO) ) this._reversedSidesVO = this._generateReversedVO(this.prototypeFaces.slice(2));
    return this._reversedSidesVO;
  }

  static _generateReversedVO(faces) {
    const inverted = faces.map(face => face.clone().invertRole()); // Same op as _generateFaces.
    const vo = this.generateVerticesForFaces(inverted);
    inverted.forEach(face => face.release());
    return vo;
  }


  /**
   * Vertices for the prototype's side walls only.
   * By default, every prototype face after the bottom (0) and top (1) faces.
   * Therefore assumes an extruded shape, which may require subclasses to override.
   * @type {VertexObject}
   */
  get sidesVO() {
     return this.reversed ? this.constructor.reversedSidesVO : this.constructor.sidesVO;
  }

  /**
   * @typedef {Object} GeometricDrawableData
   *
   * @prop {GeometricPrimitive} primitive
   * @prop {VertexObject} vo
   * @prop {Matrix<4x4>} matrix
   * @prop {number} direction
   * @prop {number} version
   */

  /**
   * Yield what a renderer needs to draw this primitive: prototype VO and the matrix to apply it.
   * Leaves yield themselves; containers yield their descendant's drawables.
   * @param {object} [opts]
   * @param {boolean} [opts.sidesOnly=false]    Only the side walls (used for holed solids).
   * @yields {GeometricDrawableData}
   */
  *drawables({ sidesOnly = false} = {}) {
    if ( !sidesOnly ) { yield* super.drawables(); return; }
    for ( const drawable of super.drawables() ) {
      drawable.vo = this.sidesVO;
      yield drawable;
    }
  }
}

/**
 * Cube, e.g. for a square token.
 */
export class CubePrimitive extends ExtrudedInstancePrimitive {

  /** @type {string} */
  static TYPE = "CubePrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  /**
   * Create the instance face shapes for a unit cube.
   * 1 x 1 x 1 centered at 0,0,0.
   * @returns {Quad3d[]}
   */
  static createUnitCube() {
    const faces = [
      QUADS.down.clone(),
      QUADS.up.clone(),
      QUADS.north.clone(),
      QUADS.west.clone(),
      QUADS.south.clone(),
      QUADS.east.clone(),
    ];

    faces[1].setZ(0.5);
    faces[0].setZ(-0.5);

    // Adjust the sides so that they are at the region edge.
    for ( let i = 0; i < 4; i += 1 ) {
      faces[2].points[i].y = -0.5; // North.
      faces[3].points[i].x = -0.5; // West.
      faces[4].points[i].y = 0.5; // South.
      faces[5].points[i].x = 0.5; // East.
    }
    return faces;
  }


  /** @type {Faces} */
  static prototypeFaces = this.createUnitCube();

  static prototypeAABB = AABB3d.union(this.prototypeFaces.map(face => face.aabb));

  static _instanceVO;

  // Internal points follow the AABB.

  /**
   * Get the 2d polygon canvas representation of this shape, usually based on the bottom shape.
   * Assumes no rotation around the x or y axis.
   * @returns {PIXI.Polygon|PIXI.Rectangle} Polygon, or possibly other PIXI shape.
   */
  toPIXIShape() {
    // If the points are squared, return a rectangle.
    const bottom = this.bottomFaces[0];
    const points2d = bottom.points.map(pt => pt.to2d());
    let out;
    if ( isAxisAlignedRectangle(...points2d) ) out = this.aabb.toRectangle();
    else out = bottom.toPolygon2d();
    points2d.forEach(pt => pt.release());
    return out;
  }
}

/**
 * Simple extruded (along z-axis) hexagon.
 */
export class HexagonCylinderPrimitive extends ExtrudedInstancePrimitive {

  /** @type {string} */
  static TYPE = "HexagonCylinderPrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  /**
   * Create the face shapes for a unit hexagon.
   * @returns {Quad3d|Polygon3d[]}
   */
  static createUnitHexagonCylinder() {
    const res = getHexagonalShape(1, 1, CONST.TOKEN_SHAPES.TRAPEZOID_1, false);
    let poly = new PIXI.Polygon(res.points);
    poly = poly.translate(-res.center.x, -res.center.y);
    const bounds = poly.getBounds();
    poly = poly.scale(1/bounds.width, 1/bounds.height);
    if ( !poly.isPositive ) poly.reverseOrientation();
    const top = Polygon3d.fromPolygon(poly, { elevationZ: 0.5 });
    const bottom = top.clone();
    bottom.reverseOrientation();
    top.setZ(0.5);
    bottom.setZ(-0.5);
    return [bottom, top, ...top.buildTopSides(-0.5)];
  }

  static #prototypeFaces;

  static get prototypeFaces() { return (this.#prototypeFaces ??= this.createUnitHexagonCylinder()); }

  static #prototypeAABB;

  static get prototypeAABB() { return this.#prototypeAABB ??= AABB3d.union(this.prototypeFaces.map(face => face.aabb)); }

  static _instanceVO;

  /**
   * Calculate internal points for bottom, middle, and top elevations.
   * @param {InternalPoints} ip       Object in which to store the points
   * @returns {InternalPoints}
   */
  _generateInternalPoints(ip) {
    return this.constructor.calculatePolygonCylinderInternalPoints(this.topFaces[0], this.bottomFaces[0], ip);
  }
}

/**
 * Extruded (along z-axis) cylinder or ellipse
 */
export class CylinderPrimitive extends ExtrudedInstancePrimitive {

  /** @type {string} */
  static TYPE = "CylinderPrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  /**
   * Assumed number of sides for the polygon approximation of the cylinder.
   * Used to construct the sides.
   */
  static DENSITY = PIXI.Circle.approximateVertexDensity(100);

  /**
   * Create the faces for a unit cylinder.
   * @returns {Ellipse3d|Polygon3d[]}
   */
  static createUnitCylinder() {
    const top = Ellipse3d.fromCenterPoint({ x: 0, y: 0, z: 0.5 }, { radiusX: 0.5, radiusY: 0.5 });
    const bottom = Ellipse3d.fromCenterPoint({ x: 0, y: 0, z: -0.5 }, { radiusX: 0.5, radiusY: 0.5 });
    bottom.reverseOrientation();

    // Build the sides.
    top.density = this.DENSITY;
    bottom.density = this.DENSITY;
    return [bottom, top, ...top.buildTopSides(-0.5)];
  }

  static _prototypeFaces;

  static get prototypeFaces() {
    if ( !(Object.hasOwn(this, "_prototypeFaces")
      && this._prototypeFaces) ) this._prototypeFaces = this.createUnitCylinder(canvas.scene.dimensions.maxR / 10);
    return this._prototypeFaces;
  }

  static _prototypeAABB;

  static get prototypeAABB() {
     if ( !(Object.hasOwn(this, "_prototypeAABB")
       && this._prototypeAABB) ) this._prototypeAABB ??= AABB3d.union(this.prototypeFaces.map(face => face.aabb));
    return this._prototypeAABB;
  }

  static _instanceVO;

  /**
   * Calculate internal points for bottom, middle, and top elevations.
   * @param {InternalPoints} ip       Object in which to store the points
   * @returns {InternalPoints}
   */
  _generateInternalPoints(ip) {
    const top = this.topFaces[0].toPolygon3d({ density: 8 })
    const bottom = this.bottomFaces[0].toPolygon3d({ density: 8 })
    return this.constructor.calculatePolygonCylinderInternalPoints(top, bottom, ip);
  }

  /**
   * Get the 2d polygon canvas representation of this shape, usually based on the bottom shape.
   * Assumes no rotation around the x or y axis.
   * @returns {PIXI.Ellipse}
   */
  toPIXIShape() { return this.bottomFaces[0].toEllipse2d(); }
}

/**
 * Extruded (along z-axis) but always a circular top and bottom.
 */
export class CircularCylinderPrimitive extends CylinderPrimitive {

  /** @type {string} */
  static TYPE = "CircularCylinderPrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  static _instanceVO;

  /**
   * Create the faces for a unit cylinder.
   * @returns {Ellipse3d|Polygon3d[]}
   */
  static createUnitCylinder() {
    const top = Circle3d.fromCenterPoint({ x: 0, y: 0, z: 0.5 }, { radius: 0.5 });
    const bottom = Circle3d.fromCenterPoint({ x: 0, y: 0, z: -0.5 }, { radius: 0.5 });
    bottom.reverseOrientation();

    // Build the sides.
    top.density = this.DENSITY;
    bottom.density = this.DENSITY;
    return [bottom, top, ...top.buildTopSides(-0.5)];
  }

  /**
   * Get the 2d polygon canvas representation of this shape, usually based on the bottom shape.
   * Assumes no rotation around the x or y axis.
   * @returns {PIXI.Ellipse}
   */
  toPIXIShape() { return this.bottomFaces[0].toCircle2d(); }
}

/**
 * Sphere.
 */
export class SpherePrimitive extends InstancedGeometricPrimitive {

  /** @type {string} */
  static TYPE = "SpherePrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  static prototypeFaces = [new Sphere({ x: 0, y: 0 }, 0.5)];

  static prototypeAABB = AABB3d.fromSphere(this.prototypeFaces[0]);

  static _instanceVO;

  static generateInstanceVertices() {
    const vo = new VertexObject();
    vo.vertices = SphereVertices.calculateSphericalVertices({ density: 200 }); // xyz + normal
    vo.hasNormals = true;
    vo.hasUVs = false;
    vo.condense(vo);
    return vo;
  }

  static flipWinding(indices) {
    for ( let i = 0; i < indices.length; i += 3 ) {
      [indices[i], indices[i + 2]] = [indices[i + 2], indices[i]];
    }
  }

  static _generateReversedVO() {
    const vo = this.generateInstanceVertices();
    this.flipWinding(vo.indices);
    const v = vo.vertices;
    for ( let i = 0; i < v.length; i += 6 ) {
      for ( let j = 3; j < 6; j += 1 ) v[i + j] *= -1; // Point normals inward.
    }
    return vo;
  }

  // The base version reads face.points, which Sphere doesn't provide as an array.
  _generateModelVertices(vo) {
    this.modelVerticesVersion += 1;
    const src = this.instanceVO; // Already reversed if needed.
    const M = this.worldMatrix;
    const N = M.invert().transpose(); // For normals under non-uniform scale.
    const v = src.vertices.slice();
    using p = Point3d.tmp;
    for ( let i = 0; i < v.length; i += 6 ) {
      p.set(v[i], v[i + 1], v[i + 2]);
      M.multiplyPoint3d(p, p);
      v.set([p.x, p.y, p.z], i);
      p.set(v[i + 3], v[i + 4], v[i + 5]);
      N.multiplyPoint3d(p, p, 0);
      p.normalize(p);
      v.set([p.x, p.y, p.z], i + 3);
    }
    const indices = src.indices.slice();
    if ( Polygon3d.isMirroringTransform(M) ) this.constructor.flipWinding(indices);
    Object.assign(vo, { vertices: v, indices, hasNormals: true, hasUVs: false });
    return vo;
  }

  /**
   * Calculate internal points for bottom, middle, and top elevations.
   * Uses a icosahedron (12 points) + center.
   * @param {InternalPoints} ip       Object in which to store the points
   * @returns {InternalPoints}
   */
  _generateInternalPoints(ip) {
    const M = this.worldMatrix;
    const proto = this.prototypeFaces[0];
    ip.center = M.multiplyPoint3d(proto.center, new Point3d());
    const pts = proto.pointsLattice({ count: 12 }).map(pt => M.multiplyPoint3d(pt, pt));
    ip.top.corners = [pts[8], pts[10]];
    ip.top.mids = [pts[4], pts[6]];
    ip.middle.corners = [pts[0], pts[3]];
    ip.middle.mids = [pts[1], pts[2]];
    ip.bottom.corners = [pts[9], pts[11]];
    ip.bottom.mids = [pts[5], pts[7]];
    return ip;
  }

  /**
   * Solve the ray-sphere quadratic for a ray intersection of the spehere.
   * Do it in prototype space, so it handles ellipsoids and rotation.
   * This also avoids throwing an error because the Sphere has no plane.
   */
  rayIntersection(rayOrigin, rayDirection, opts = {}) {
    const toLocal = this.worldMatrix.invert();
    using o = toLocal.multiplyPoint3d(rayOrigin);
    using d = toLocal.multiplyPoint3d(rayDirection, Point3d.tmp, 0); // w = 0: a direction.
    const { center, radiusSquared } = this.prototypeFaces[0];
    using oc = o.subtract(center);

    const a = d.dot(d);
    const b = 2 * oc.dot(d);
    const disc = (b * b) - (4 * a * (oc.dot(oc) - radiusSquared));
    if ( !a || disc <= 0 ) return null; // Miss or graze.

    const root = Math.sqrt(disc);
    const s = this.reversed ? -1 : 1; // +1 enters material.
    const crossings = [
      { t: (-b - root) / (2 * a), s, ds: null },
      { t: (-b + root) / (2 * a), s: -s, ds: null },
    ];
    const C = this.constructor;
    return C.firstBlockedT(C.clusterCrossings(crossings), { ...opts, direction: this.direction });
  }

  validate() { return this.prototypeFaces[0].radius > 0; }

  /**
   * Slice this 3d shape with a vertical plane, returning 2d cross-section(s).
   * A vertical plane always cuts an ellipsoid in an ellipse. Solve for it exactly,
   * for any rotation and scale.
   * @param {PIXI.Point} start     Starting point of the slice on the XY plane
   * @param {PIXI.Point} end        Ending point of the slice on the XY plane
   * @returns {CutawayPolygon[]}
   */
  verticalSlice(start, end) {
    if ( start.almostEqual(end) ) return [];
    if ( !this.aabb.overlapsSegment(start, end, ["x", "y"]) ) return [];

    using dir = PIXI.Point.tmp;
    end.subtract(start, dir).normalize(dir);

    // The slice plane is start + u*dir + z*up. Move it into prototype space.
    const toLocal = this.worldMatrix.invert();
    using o = toLocal.multiplyPoint3d(Point3d.tmp.set(start.x, start.y, 0));
    using du = toLocal.multiplyPoint3d(Point3d.tmp.set(dir.x, dir.y, 0), Point3d.tmp, 0);
    using dz = toLocal.multiplyPoint3d(Point3d.tmp.set(0, 0, 1), Point3d.tmp, 0);
    const { center, radiusSquared } = this.prototypeFaces[0];
    using w = o.subtract(center);

    // Solve |w + u*du + z*dz|^2 = r^2 for (u, z).
    const a = du.dot(du);
    const h = du.dot(dz);
    const c = dz.dot(dz);
    const bu = w.dot(du);
    const bz = w.dot(dz);
    const det = (a * c) - (h * h);
    const u0 = ((h * bz) - (c * bu)) / det;
    const z0 = ((h * bu) - (a * bz)) / det;
    const K = radiusSquared - w.dot(w) - ((bu * u0) + (bz * z0));
    if ( !(K > 0) ) return []; // Miss or graze.

    const n = 48;
    const pts = [];
    for ( let i = 0; i < n; i += 1 ) {
      const theta = (2 * Math.PI * i) / n;
      const z = Math.sqrt((K * a) / det) * Math.sin(theta);
      const u = (Math.sqrt(K / a) * Math.cos(theta)) - ((h / a) * z);
      pts.push(u0 + u, z0 + z);
    }

    const cutaway = CutawayPolygon.fromCutawayPoints(pts, start, end);
    if ( cutaway.isPositive ^ this.isHole ) cutaway.reverseOrientation(); // Also fixes #9.
    return [cutaway];
  }

  // ----- NOTE: Debug ----- //

  /**
   * Test whether all faces of this shape face outward as expected.
   * Outward means from an outside viewer, the face is counter-clockwise.
   * @returns {boolean} True if all faces point outward.
   */
  prototypeFacesOutward() {
    using origin = Point3d.tmp.set(0, 0, 0);
    return !this.prototypeFaces[0].isFacing(origin);
  }

  /**
   * Test whether all faces of this shape face outward as expected.
   * Outward means from an outside viewer, the face is counter-clockwise.
   * @returns {boolean} True if all faces point outward.
   */
  facesOutward() {
    return !this.faces[0].isFacing(this.center)
  }
}

