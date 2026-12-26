/* globals
CONFIG,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { GeometricPrimitive } from "./GeometricPrimitive.js";
import { Polygon3d, Polygons3d } from "../3d/Polygon3d.js";
import { buildModelMatrixClass } from "../ModelMatrix.js";
import { Point3d } from "../3d/Point3d.js";
import { GEOMETRY_LIB_ID } from "../const.js";
import { CutawayPolygon } from "../CutawayPolygon.js";
import { AABB3d } from "../3d/AABB3d.js";
import { MatrixFloat32 } from "../Matrix.js";

const ModelMatrixAnchor = buildModelMatrixClass({
  dims: 4,
  matrixClass: MatrixFloat32,
  anchor: true,
});

/**
 * ModelGeometricPrimitives are one-offs.
 * They are not updated; instead they would get destroyed and rebuilt.
 * To facilitate re-use, the prototype faces can be provided or
 * calculated using canvasToPrototypeFaces. Then the model matrix can modify the resulting faces.
 */
export class ModelGeometricPrimitive extends GeometricPrimitive {

  /** @type {string} */
  static TYPE = "ModelGeometricPrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  constructor(id, prototypeFaces) {
    super(id);
    this.prototypeFaces = prototypeFaces;
    AABB3d.union(this.prototypeFaces.map(face => face.aabb), this.prototypeAABB);
  }

  /**
   * Destroy this geometric primitive, releasing associated memory in buffers.
   */
  destroy() {
    this.prototypeFaces.forEach(face => face.release());
    this.prototypeFaces.length = 0;
    super.destroy();
  }

  // ----- NOTE: Faces ----- //

  /**
   * @param {Polygon3d[]} faces
   * @param {object} [opts]                   Parameters used to translate canvas faces back to prototype
   * @param {Point3d} [opts.center]
   * @param {Point3d} [opts.dims]
   * @param {Point3d} [opts.angles]
   * @param {Point3d} [opts.anchors]
   * @returns {Polygon3d} Prototype faces, which may be same as faces.
   */
  static canvasToPrototypeFaces(faces, opts = {}) {
    // Default approach is that the faces equal the prototype faces; model matrix is identity.
    if ( !(opts.center || opts.dims || opts.angles || opts.anchors ) ) return faces;

    // Build a matrix to transform each face;
    const M = this.toPrototypeModel(opts);
    const invTransposeM = M.invert().transpose();
    const mirrors = Polygon3d.isMirroringTransform(M);
    return faces.map(face => face.transform(M, invTransposeM, mirrors));
  }

  /**
   * Build the model used to convert canvas faces to a prototype.
   * @param {object} [opts]                   Parameters used to translate canvas faces back to prototype
   * @param {Point3d} [opts.center]
   * @param {Point3d} [opts.dims]
   * @param {Point3d} [opts.angles]
   * @param {Point3d} [opts.anchors]
   * @returns {Matrix}
   */
  static toPrototypeModel({ center, dims, angles, anchors } = {}) {
    // Build a model matrix.
    const modelMatrix = ModelMatrixAnchor.create();
    if ( center ) modelMatrix.translation = center;
    if ( angles ) modelMatrix.rotation = angles;
    if ( dims ) modelMatrix.scale = dims;
    if ( anchors ) modelMatrix.anchor = anchors;

    // Invert the model matrix to construct prototype faces.
    // Use the inverse to construct the prototype faces.
    return modelMatrix.model.invert();
  }

}

/**
 * Planar polygon. Use for some polygon alpha shapes.
 */
export class PlanarPolygonPrimitive extends ModelGeometricPrimitive {

  /** @type {string} */
  static TYPE = "PlanarPolygonPrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  /** @type {boolean} */
  static IS_CLOSED = false;

  /**
   * Force the face to face outward from a given point.
   * @param {Polygon3d[]} faces
   * @param {Point3d} center
   * @returns {Polygon3d[]} The faces, modified in place
   */
  static _faceUp(face) {
    using ctr = face.center.clone();
    ctr.z -= 1;
    if ( face.isFacing(ctr) ) face.reverseOrientation();
    return face;
  }

  /**
   * Build a shape from a 3d polygon.
   * @param {string} id           Identifier for this shape
   * @param {Polygon3d} poly3d    3d planar polygon to use
   * @param {object} [opts]                   Parameters used to translate canvas faces back to prototype
   * @param {Point3d} [opts.center]
   * @param {Point3d} [opts.dims]
   * @param {Point3d} [opts.angles]
   * @param {Point3d} [opts.anchors]
   * @returns {PlanarPolygonPrimitive}
   */
  static fromPolygon3d(id, poly3d, opts) {
    const prototypeFace = this.canvasToPrototypeFaces([poly3d], opts)[0];
    return new this(id, [prototypeFace]);
  }

  get baseFace() { return this.faces[0]; }

  validate() { return this._hasConsistentFaceDirection(); }

  _hasConsistentFaceDirection() {
    // Confirm the prototype face is oriented same as the original.
    const prototypeFace = this.prototypeFaces[0];
    const poly3d = this.baseFace;
    const ctr = poly3d.centroid.clone();
    ctr.z += 1;
    const protoCenter = Point3d.tmp.set(0, 0, 1); // 1 above the origin.
    return !(prototypeFace.isFacing(protoCenter) ^ poly3d.isFacing(ctr));
  }

  /**
   * Slice this 3d shape with a vertical plane, returning 2d cross-section(s).
   * @param {PIXI.Point} start     Starting point of the slice on the XY plane
   * @param {PIXI.Point} end        Ending point of the slice on the XY plane
   * @returns {CutawayPolygon[]}
   */
  verticalSlice(start, end, { thickness = 1 } = {}) {
    if ( start.almostEqual(end) ) return [];
    if ( !this.aabb.overlapsSegment(start, end, ["x", "y"]) ) return [];
    const polys = this.baseFace.polygons ?? [this.baseFace];
    const topZ = polys[0].points[0].z;
    const bottomZ = topZ - thickness;
    const opts = { topElevationFn: () => topZ, bottomElevationFn: () => bottomZ };
    let cutaways = polys.flatMap(poly => poly.toPolygon2d().cutaway(start, end, opts));
    if ( cutaways.length > 1 ) cutaways = CONFIG[GEOMETRY_LIB_ID].CONFIG.ClipperPaths.fromPolygons(cutaways)
      .union()
      .clean()
      .toPolygons()
      .map(p => CutawayPolygon.fromPolygon(p, start, end));

    // Reverse orientation if the shape is a hole. Cutaway holes are isPositive === true.
    const isHole = this.isHole;
    cutaways.forEach(poly => {
      if ( poly.isPositive ^ isHole ) poly.reverseOrientation();
    });
    return cutaways;
  }


}

/**
 * Extruded polygon primitive.
 * A 2d planar polygon parallel to the XY axis is extruded along the z axis, with vertical sides.
 * Typical for regions.
 */
export class ExtrudedPolygonPrimitive extends ModelGeometricPrimitive {

  /** @type {string} */
  static TYPE = "ExtrudedPolygonPrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  // Align with properties/methods of ExtrudedInstancePrimitive.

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
   * @returns {PIXI.Polygon}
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

  reverseOrientation() {
    this._sidesVO = null;
    return super.reverseOrientation();
  }

  // ----- NOTE: Drawables ----- //

  /**
   * Yield what a renderer needs to draw this primitive: prototype VO and the matrix to apply it.
   * Leaves yield themselves; containers yield their descendant's drawables.
   * @param {object} [opts]
   * @param {boolean} [opts.sidesOnly=false]    Only the side walls (used for holed solids).
   * @yields {GeometricDrawableData}
   */
  *drawables({ sidesOnly = false} = {}) {
    for ( const drawable of super.drawables() ) {
      if ( sidesOnly ) drawable.vo = this.sidesVO;
      yield drawable;
    }
  }

  /** @type {VertexObject} */

  _sidesVO;

  /**
   * Vertices for the prototype's side walls only.
   * By default, every prototype face after the bottom (0) and top (1) faces.
   * Therefore assumes an extruded shape, which may require subclasses to override.
   * @type {VertexObject}
   */
  get sidesVO() {
    if ( !this._sidesVO ) {
      const faces = this.prototypeFaces.slice(2);
      const use = this.reversed ? faces.map(f => f.clone().invertRole()) : faces;
      this._sidesVO = this.constructor.generateVerticesForFaces(use);
      if ( this.reversed ) use.forEach(f => f.release());
    }
    return this._sidesVO;
  }

  _generateInstanceVertices(vo) {
    const faces = this.reversed ? this.prototypeFaces.map(f => f.clone().invertRole()) : this.prototypeFaces;
    this.constructor.generateVerticesForFaces(faces, vo);
    if ( this.reversed ) faces.forEach(f => f.release());
    return vo;
  }

  /**
   * Elevation at a canvas location, based on the top of the region at that point.
   * @param {PIXI.Point} canvasLoc          X,Y location in grid coordinates
   * @param {object} [opts]                 Options passed to child classes
   * @returns {number|null} Z-value in pixel units or null if not within the shape.
   */
  elevationAtCanvasLocation(canvasLoc, _opts) {
    // Shoot ray straight down; test only top faces.
    using rayOrigin = Point3d.tmp.set(canvasLoc.x, canvasLoc.y, 1e10);
    using rayDirection = Point3d.tmp.set(0, 0, -1);
    const t = this.rayIntersection(rayOrigin, rayDirection, { faces: this.topFaces });
    using ix = Point3d.tmp;
    rayOrigin.add(rayDirection.multiplyScalar(t, ix), ix);
    return ix ? ix.z : null;
  }

  // ----- NOTE: Factory functions ----- //

  /**
   * Build an extruded (along the z-axis) shape from a 2d prototype polygon.
   * @param {string} id           Identifier for this shape.
   * @param {PIXI.Polygon|PIXI.Circle|PIXI.Rectangle|PIXI.Ellipse} poly   Polygon to use.
   * @param {object} [opts]
   * @param {number} [opts.topZ]        Top elevation
   * @param {number} [opts.bottomZ]     Bottom elevation
   * @param {number} [opts.density]     Density when dealing with circles, ellipses
   * @returns {ExtrudedPolygonPrimitive}
   */
  static fromPrototypePolygon(id, poly, { topZ = 0.5, bottomZ = -0.5, density } = {}) {
    const top = Polygon3d.fromPIXIShape(poly, { elevationZ: topZ, density });
    const prototypeFaces = this._facesFromPolygon3d(top, { topZ, bottomZ, epsilon: 1e-08 });
    return new this(id, prototypeFaces);
  }

  /**
   * Build an extruded (along the z-axis) shape from a 2d polygon.
   * @param {string} id           Identifier for this shape.
   * @param {PIXI.Polygon|PIXI.Circle|PIXI.Rectangle|PIXI.Ellipse} poly   Polygon to use.
   * @param {object} [opts]
   * @param {number} [opts.topZ]        Top elevation
   * @param {number} [opts.bottomZ]     Bottom elevation
   * @param {number} [opts.density]     Density when dealing with circles, ellipses
   * @returns {ExtrudedPolygonPrimitive}
   */
  static fromPolygon(id, poly, opts = {}) {
    this._makeElevationFinite(opts);
    const isHole = !poly.isPositive;
    const top = Polygon3d.fromPIXIShape(poly, { elevationZ: opts.topZ, density: opts.density, isHole });
    const faces = this._facesFromPolygon3d(top, opts);
    const prototypeFaces = this.canvasToPrototypeFaces(faces, opts);
    const out = new this(id, prototypeFaces);
    out.isHole = isHole;
    return out;
  }

  // ----- NOTE: Factory helpers to construct faces ----- //

  /**
   * Make elevation top and bottom options finite.
   * @param {object} [opts]
   * @param {number} [opts.topZ]        Top elevation
   * @param {number} [opts.bottomZ]     Bottom elevation
   * @returns {object} The options, modified in place if present already
   */
  static _makeElevationFinite(opts = {}) {
    opts.topZ ??= Number.POSITIVE_INFINITY;
    opts.bottomZ ??= Number.NEGATIVE_INFINITY;
    if ( !isFinite(opts.topZ) ) opts.topZ = 1e06;
    if ( !isFinite(opts.bottomZ) ) opts.bottomZ = -1e06;
    return opts;
  }

  /**
   * Extrude a polygon 3d down, adding sides and a matching bottom.
   * Assumes that the top is parallel to XY plane.
   * @param {Polygon3d} top       The top shape
   * @param {number} bottomZ      The bottom elevation
   * @returns {Polygon3d[]}
   */
  static _facesFromPolygon3d(top, { bottomZ, epsilon = 1e-04 } = {}) {
    const bottom = top.clone();
    bottom.setZ(bottomZ);
    bottom.reverseOrientation();

    // Larger epsilon because these side will eventually be transformed to a smaller prototype.
    return [bottom, top, ...top.buildTopSides(bottomZ, epsilon)];
  }

  // ----- NOTE: Queries ---- //

  /**
   * Determine all top, bottom, and mid corners along with midpoints for the
   * bottom, middle, and top elevations.
   * @param {InternalPoints} ip       Object in which to store the points
   * @returns {InternalPoints}
   */
  _generateInternalPoints(ip) {
    return this.constructor.calculatePolygonCylinderInternalPoints(this.topFaces[0], this.bottomFaces[0], ip);
  }

  /**
   * Slice this 3d shape with a vertical plane, returning 2d cross-section(s).
   * @param {PIXI.Point} start     Starting point of the slice on the XY plane
   * @param {PIXI.Point} end        Ending point of the slice on the XY plane
   * @returns {CutawayPolygon[]}
   */
  verticalSlice(start, end, { topZ, bottomZ } = {}) {
    if ( start.almostEqual(end) ) return [];
    if ( !this.aabb.overlapsSegment(start, end, ["x", "y"]) ) return [];

    // If this object is rotated such that the top face is not parallel to XY, cutawayBasicShape will fail.
    const rot = this.modelMatrix.rotation;
    if ( rot.x || rot.y ) return super.verticalSlice(start, end);

    // Because the bottom face is parallel to XY plane, we can just drop the Z axis.
    bottomZ ??= this.bottomZ;
    topZ ??= this.topZ;
    const poly = this.bottomFaces[0].toPolygon2d();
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
    return cutaways;
  }


   // ----- NOTE: Debug ----- //

  _hasConsistentFaceDirection(faces) {
    if ( !faces || faces.length < 3 ) return 0;

    const iter = faces.values();
    const firstFace = iter.next().value;
    const expectedDir = this.constructor.testFaceOrientation(firstFace, faces);
    if ( expectedDir === 0 ) return 0;

    for ( const face of iter ) {
      if ( this.constructor.testFaceOrientation(face, faces) !== expectedDir ) return 0;
    }
    return expectedDir;
  }

}

export class ExtrudedPolygonPrimitiveWithHoles extends ExtrudedPolygonPrimitive {

  /** @type {string} */
  static TYPE = "ExtrudedPolygonPrimitiveWithHoles";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  /**
   * Extrudes polygons for a single island (one solid + its holes).
   * @param {string} id                 Identifier for this shape.
   * @param {(PIXI.Polygon|PIXI.Circle|PIXI.Rectangle|PIXI.Ellipse)[]} solids        Solid 2d polygon to use
   * @param {(PIXI.Polygon|PIXI.Circle|PIXI.Rectangle|PIXI.Ellipse)[]} holes      2d polygon holes to use
   * @param {object} [opts]
   * @param {number} [opts.topZ]        Top elevation
   * @param {number} [opts.bottomZ]     Bottom elevation
   * @param {number} [opts.density]     Density when dealing with circles, ellipses
   * @returns {ExtrudedPolygonPrimitive}
   */
  static fromPolygons() {
    console.error("ExtrudedPolygonPrimitiveWithHoles#fromPolygons is not implemented. Use only 1 solid per extruded shape.");
  }

  /**
   * Extrudes polygons for a single island (one solid + its holes).
   * @param {string} id           Identifier for this shape.
   * @param {PIXI.Polygon|PIXI.Circle|PIXI.Rectangle|PIXI.Ellipse} solid   Polygon to use.
   * @param {(PIXI.Polygon|PIXI.Circle|PIXI.Rectangle|PIXI.Ellipse)[]} holes      2d polygon holes to use
   * @param {object} [opts]
   * @param {number} [opts.topZ]        Top elevation
   * @param {number} [opts.bottomZ]     Bottom elevation
   * @returns {ExtrudedPolygonPrimitive}
   */
  static fromPolygon(id, solid, holes = [], opts = {}) {
    if ( !holes.length ) return super.fromPolygon(id, solid, opts);
    this._makeElevationFinite(opts);

    const top = new Polygons3d();
    top.polygons.push(Polygon3d.fromPIXIShape(solid, { elevationZ: opts.topZ || 0, isHole: false }));
    top.polygons.push(...holes.map(hole => Polygon3d.fromPIXIShape(hole, { elevationZ: opts.topZ || 0, isHole: true })));
    const faces = this._facesFromPolygon3d(top, opts);
    const allProtoFaces = this.canvasToPrototypeFaces(faces, opts);
    return new this(id, allProtoFaces);
  }

  /**
   * Cuts the extruded polygon with a vertical plane and returns 2D rectangular cross-sections.
   * @param {PIXI.Point|Point3d} start     Starting point of the slice on the XY plane
   * @param {PIXI.Point|Point3d} end       Ending point of the slice on the XY plane
   * @returns {CutawayPolygon[]} Array of CutawayPolygon cross-sections (solids and holes)   */
  verticalSlice(start, end, { topZ, bottomZ } = {}) {
    if ( start.almostEqual(end) ) return [];
    if ( !this.aabb.overlapsSegment(start, end, ["x", "y"]) ) return [];

    // Construct the 2d cutaway polygons, accounting for holes.
    const { topFaces, bottomFaces } = this;
    if ( !(topFaces.length && bottomFaces.length) ) {
      console.warn(`${this.constructor.name}|Top or bottom faces not defined`, { topFaces, bottomFaces });
      return [];
    }
    if ( topFaces.length > 1 || bottomFaces.length > 1 ) console.warn(`${this.constructor.name}|Top or bottom faces unexpectedly more than 1`, { topFaces, bottomFaces });
    const topFace = topFaces[0];
    const bottomFace = bottomFaces[0];

    if ( !bottomFace.polygons ) return super.verticalSlice(start, end, { topZ, bottomZ });

    // Determine top and bottom elevations.
    topZ ??= topFace.points[0].z;
    bottomZ ??= bottomFace.points[0].z;
    const opts = {
      topElevationFn: () => topZ,
      bottomElevationFn: () => bottomZ,
    };

    // Because the bottom face is parallel to XY plane, we can just drop the Z axis.
    let cutaways = [];
    for ( const poly of this.bottomFace.polygons ) {
      const poly2d = poly.toPolygon2d().cutaway(start, end, opts);
      if ( poly2d ) cutaways.push(...poly2d);
    }
    if ( !cutaways.length ) return [];

    // Use Clipper to union the cutaways. Holes go straight through, leaving 1+ solid polygons.
    // Must convert from distance squared to ensure correct intersections of any diagonals.
    // For this basic ExtrudedPolygonPrimitiveWithHoles, no diagonals should exist.
    // (Flat top + flat bottom + vertical sides ==> rectangle cutaways)
    const paths = CONFIG[GEOMETRY_LIB_ID].CONFIG.ClipperPaths.fromPolygons(cutaways);
    const out = paths
      .union()
      .clean()
      .toPolygons();

    cutaways = out.map(poly => CutawayPolygon.fromPolygon(poly, start, end));

    // Reverse orientation if the shape is a hole. Cutaway holes are isPositive === true.
    const isHole = this.isHole;
    cutaways.forEach(poly => {
      if ( poly.isPositive ^ isHole ) poly.reverseOrientation();
    });
    return cutaways;
  }

  /**
   * Validate this shape. If this instance represents open caps (no vertical side walls),
   * validate cap face orientations; otherwise use standard closed-solid validation.
   * @returns {boolean}
   */
  validate() {
    const isCaps = this.prototypeFaces.length === 2
      || this.prototypeFaces.every(face => !face.plane.normal.z.almostEqual(0));

    if ( isCaps ) {
      const worldDir = this.isHole ? -1 : 1;
      const protoDir = (this.isHole !== this.reversed) ? -1 : 1;
      return this._validateCapFaces(this.prototypeFaces, protoDir)
        && this._validateCapFaces(this.faces, worldDir);
    }
    return super.validate();
  }

  /**
   * @param {Polygon3d[]} faces
   * @param {1|-1} expectedDir
   * @returns {boolean}
   */
  _validateCapFaces(faces, expectedDir = 1) {
    if ( !faces || faces.length < 2 ) return false;
    if ( faces.some(face => !face.isValid()) ) return false;
    const bottomFace = faces[0];
    if ( Math.sign(bottomFace.plane.normal.z) !== -expectedDir ) return false;
    for ( let i = 1, iMax = faces.length; i < iMax; i += 1 ) {
      if ( Math.sign(faces[i].plane.normal.z) !== expectedDir ) return false;
    }
    return true;
  }

}
