/* globals
foundry,
*/
"use strict";

import { Point3d } from "./Point3d.js";
import { gridUnitsToPixels } from "../util.js";
import { AABB2d } from "../AABB.js";
import { Quad3d } from "./Polygon3d.js";

const axes = {
  x: new Point3d(1, 0, 0),
  y: new Point3d(0, 1, 0),
  z: new Point3d(0, 0, 1),
};
Object.freeze(axes.x);
Object.freeze(axes.y);
Object.freeze(axes.z);

// Temporary points. Need 8 to accommodate the transform method.
const tmpPoints = Point3d.createN(8);

export class AABB3d extends AABB2d {

  /** @type {string} */
  static TYPE = "AABB3d";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  static POINT_CLASS = Point3d;

  static axes = ["x", "y", "z"];

  /** @type {Point3d} */
  min = new this.constructor.POINT_CLASS(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);

  /** @type {Point3d} */
  max = new this.constructor.POINT_CLASS(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY);

  get zHeight() { return this.max.z - this.min.z; }

  /**
   * Determine the min/max for a number or array of numbers.
   * Default to [-∞, ∞]
   * @param {number|number[]}
   * @returns {object}
   * - @prop {number} min
   * - @prop {number} max
   */
  static getMinMaxForValues(values) {
    values ??= [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
    if ( Number.isNumeric(values) ) values = [values];
    return Math.minMax(...values);
  }

  // ----- NOTE: Static factory methods ----- //

  /**
   * Convert a 2d AABB to a 3d AABB, by adding min and max z.
   * @param {AABB2d} aabb2d           The 2d aabb
   * @param {number|number[]} z       Elevation(s) to use
   * @param {AABB3d} [out]
   * @returns {AABB3d}
   */
  static fromAABB2d(aabb2d, z, out) {
    out ??= new this();
    z = this.getMinMaxForValues(z);
    out.min.set(aabb2d.min.x, aabb2d.min.y, z.min);
    out.max.set(aabb2d.max.x, aabb2d.max.y, z.max);
    return out;
  }

  /**
   * @param {PIXI.Circle} circle            2d circle, assumed to be flat on the plane
   * @param {number|number[]} z             Elevation(s) to use
   * @param {AABB3d} [out]
   */
  static fromCircle(circle, z, out) {
    out ??= new this();
    super.fromCircle(circle, out);
    z = this.getMinMaxForValues(z);
    out.min.z = z.min;
    out.max.z = z.max;
    return out;
  }

  /**
   * @param {PIXI.Ellipse} ellipse          2d ellipse, assumed to be flat on the plane
   * @param {number|number[]} z             Elevation(s) to use
   * @param {AABB3d} [out]
   */
  static fromEllipse(ellipse, z, out) {
    out ??= new this();
    super.fromEllipse(ellipse, out);
    z = this.getMinMaxForValues(z);
    out.min.z = z.min;
    out.max.z = z.max;
    return out;
  }

  /**
   * @param {PIXI.Rectangle} rect           2d rectangle, assumed to be flat on the plane
   * @param {number|number[]} z
   * @param {AABB3d} [out]
   */
  static fromRectangle(rect, z, out) {
    out ??= new this();
    super.fromRectangle(rect, out);
    z = this.getMinMaxForValues(z);
    out.min.z = z.min;
    out.max.z = z.max;
    return out;
  }

  /**
   * @param {PIXI.RoundedRectangle} rect           2d rectangle, assumed to be flat on the plane
   * @param {number|number[]} z
   * @param {AABB3d} [out]
   */
  static fromRoundedRectangle(rrect, z, out) {
    // Ignore the rounded edges.
    return this.fromRectangle(rrect, z, out);
  }

  /**
   * @param {PIXI.Polygon} poly             2d polygon, assumed to be flat on the plane
   * @param {number|number[]} z             Elevation(s) to use
   * @param {AABB3d} [out]
   */
  static fromPolygon(poly, z, out) {
    out ??= new this();
    super.fromPolygon(poly, out);
    z = this.getMinMaxForValues(z);
    out.min.z = z.min;
    out.max.z = z.max;
    return out;
  }

  /**
   * @param {PIXI.Polygon|PIXI.Circle|PIXI.Ellipse|PIXI.Rectangle} poly   2d polygon, assumed flat
   * @param {number|number[]} z             Elevation(s) to use
   * @param {AABB3d} [out]
   */
  static fromShape(shape, z, out) {
    out ??= new this();
    if ( shape.is("AABB3d") ) {
      shape.clone(out);
      if ( !z ) return out;
    } else super.fromShape(shape, out);
    z = this.getMinMaxForValues(z);
    out.min.z = z.min;
    out.max.z = z.max;
    return out;
  }

  /**
   * @param {Tile} tile
   * @returns {AABB3d}
   */
  static fromTile(tile, out) {
    out ??= new this();
    super.fromTile(tile, out);
    const elevZ = tile.elevationZ;
    out.max.z = elevZ;
    out.min.z = elevZ;
    return out;
  }

  static fromTileDocument(tileD, out) {
    out ??= new this();
    super.fromTileDocument(tileD, out);
    const elevZ = gridUnitsToPixels(tileD.elevation);
    out.max.z = elevZ;
    out.min.z = elevZ;
    return out;
  }

  static fromLevel(level, opts) {
    opts.out ??= new this();
    const out = super.fromLevel(level, opts);
    out.min.z = gridUnitsToPixels(level.elevation.bottom);
    out.max.z = gridUnitsToPixels(level.elevation.top);
    return out;
  }

  /**
   * @param {Edge} edge
   * @returns {AABB3d}
   */
  static fromWall(wall, out) {
    const { topZ, bottomZ } = wall.document;
    out = super.fromWall(wall, out);
    out.min.z = bottomZ;
    out.max.z = topZ;
    return out;
  }

  static fromWallDocument(wallD, out) {
    out = super.fromWallDocument(wallD, out);
    out.max.z = wallD.topZ;
    out.min.z = wallD.bottomZ;
    return out;
  }

  /**
   * @param {Edge} edge
   * @returns {AABB3d}
   */
  static fromEdge(edge, out) {
    out ??= new this();
    super.fromEdge(edge, out);
    const { a, b } = edge.elevationLibGeometry;
    out.min.z = Math.min(a.bottom ?? Number.NEGATIVE_INFINITY, b.bottom ?? Number.NEGATIVE_INFINITY);
    out.max.z = Math.max(a.top ?? Number.POSITIVE_INFINITY, b.top ?? Number.POSITIVE_INFINITY);
    return out;
  }

  /**
   * @param {Token} token
   * @returns {AABB3d}
   */
  static fromToken(token, out) {
    out ??= new this();
    super.fromToken(token, out);
    const { topZ, bottomZ } = token.document;
    out.min.z = bottomZ;
    out.max.z = topZ;
    return out;
  }

  /**
   * @param {TokenDocument} tokenD
   * @returns {AABB3d}
   */
  static fromTokenDocument(tokenD, out) {
    out ??= new this();
    super.fromTokenDocument(tokenD, out);
    out.min.z = tokenD.bottomZ;
    out.max.z = tokenD.topZ;
    return out;
  }

  /**
   * @param {Sphere} sphere
   * @returns {AABB3d}
   */
  static fromSphere(sphere, out) {
    out ??= new this();
    const { center, radius } = sphere;
    out.min.set(center.x - radius, center.y - radius, center.z - radius);
    out.max.set(center.x + radius, center.y + radius, center.z + radius);
    return out;
  }

  /**
   * @param {Polygon3d} poly3d
   * @returns {AABB3d}
   */
  static fromPolygon3d(poly3d, out) {
    if ( poly3d.is("Circle3d") ) return this.fromCircle3d(poly3d, out);
    return this.fromPoints(poly3d.points, out);
  }

  /**
   * @param {Ellipse3d} ellipse3d
   * @param {AABB3d} [out]
   * @returns {AABB3d}
   */
  static fromEllipse3d(ellipse3d, out) {
    out ??= new this();

    // Half-extent along each axis is hypot(vx[axis], vy[axis]).
    const { vx, vy } = ellipse3d.radiusVectors();
    const c = ellipse3d.center;
    const ex = Math.hypot(vx.x, vy.x);
    const ey = Math.hypot(vx.y, vy.y);
    const ez = Math.hypot(vx.z, vy.z);
    out.min.set(c.x - ex, c.y - ey, c.z - ez);
    out.max.set(c.x + ex, c.y + ey, c.z + ez);
    vx.release();
    vy.release();
    return out;
  }

  /**
   * @param {Circle3d} circle3d
   * @param {AABB3d} [out]
   * @returns {AABB3d}
   */
  static fromCircle3d(circle3d, out) {
    out ??= new this();
    const { x: cx, y: cy, z: cz } = circle3d.center;
    const n = circle3d.plane.normal; // Unit length; Ellipse3d#transform normalizes it.
    const r = circle3d.radius.x;
    const ex = r * Math.sqrt(Math.max(0, 1 - (n.x * n.x)));
    const ey = r * Math.sqrt(Math.max(0, 1 - (n.y * n.y)));
    const ez = r * Math.sqrt(Math.max(0, 1 - (n.z * n.z)));
    out.min.set(cx - ex, cy - ey, cz - ez);
    out.max.set(cx + ex, cy + ey, cz + ez);
    return out;
  }

  // ----- NOTE: Overlap tests ----- //

  /**
   * Generic overlaps test.
   * @param {*} shape
   * @returns {boolean}
   */
  overlaps(shape) {
    if ( shape.is("AABB3d") ) return this.overlapsAABB(shape);
    if ( shape.is("AABB2d") ) return shape.overlapsAABB(this); // Ignore z axis.
    if ( shape.is("Plane") ) return this.overlapsPlane(shape);
    return super.overlaps(shape);
  }

  /**
   * Test if this AABB overlaps a plane.
   * @param {Plane} plane
   * @param {number} [epsilon=0]   Tolerance for grazing/touching planes.
   * @returns {boolean}
   */
  overlapsPlane(plane, epsilon = 1e-06) {
    // Projected-radius (SAT) test: compute the box center and half-extents from min/max,
    // compare the signed distance from the center to the plane against the box's projected radius
    // and check for overlap within an optional tolerance.

    // Guard against degenerate/unbounded AABBs (e.g., ±Infinity).
    using center = this.getCenter();
    if ( !(Number.isFinite(center.x)
      && Number.isFinite(center.y)
      && Number.isFinite(center.z)) ) return this.overlapsInfinitePlane(plane, epsilon);

    // Signed distance from center to plane: n · (c - p).
    const { normal, point } = plane;
    using cDelta = center.subtract(point);
    const dist = normal.dot(cDelta);

    // Maximum projection radius of the AABB onto the plane normal.
    using extants = this.getExtents();
    using nAbs = normal.abs();
    const radius = nAbs.dot(extants);
    return Math.abs(dist) <= (radius + epsilon);
  }

  /**
   * Fallback plane overlap test when min/max contain infinite components.
   * @param {Plane} plane
   * @param {number} [epsilon=0]
   * @returns {boolean}
   */
  overlapsInfinitePlane(plane, epsilon = 1e-06) {
    const { min, max } = this;
    const { normal, point } = plane;

    // Pick the corner most aligned with +n (pMax) and -n (pMin).
    using p = Point3d.tmp;
    using q = Point3d.tmp;

    p.x = normal.x >= 0 ? max.x : min.x;
    p.y = normal.y >= 0 ? max.y : min.y;
    p.z = normal.z >= 0 ? max.z : min.z;

    q.x = normal.x >= 0 ? min.x : max.x;
    q.y = normal.y >= 0 ? min.y : max.y;
    q.z = normal.z >= 0 ? min.z : max.z;

    using pDelta = p.subtract(point);
    using qDelta = q.subtract(point);
    const dMax = normal.dot(pDelta);
    const dMin = normal.dot(qDelta);

    // If both extreme corners are strictly on the same side, there is no overlap.
    if ( dMin > epsilon && dMax > epsilon ) return false;
    if ( dMin < -epsilon && dMax < -epsilon ) return false;
    return true;
  }

  /**
   * Does this AABB overlap a wall or edge?
   * @param {Wall|Edge} edge
   * @returns {boolean}
   */
  overlapsEdge(edge) {
    if ( edge instanceof foundry.canvas.placeables.Wall ) edge = edge.edge;
    const a = Point3d.tmp.copyFrom(edge.a);
    const b = Point3d.tmp.copyFrom(edge.a);
    const c = Point3d.tmp.copyFrom(edge.b);
    const d = Point3d.tmp.copyFrom(edge.b);
    const elev = edge.elevationLibGeometry;
    a.z = elev.a.top ?? Number.MAX_SAFE_INTEGER;
    b.z = elev.a.bottom ?? Number.MIN_SAFE_INTEGER;
    c.z = elev.b.bottom ?? Number.MIN_SAFE_INTEGER;
    d.z = elev.b.top ?? Number.MAX_SAFE_INTEGER;
    const quad = Quad3d.from4Points(a, b, c, d);
    return this.overlapsConvexPolygon3d(quad);
  }

  /**
   * Test if a convex planar shape overlaps the bounds.
   * @param {Polygon3d} poly3d
   * @return {boolean}
   */
  overlapsConvexPolygon3d(poly3d) {
    if ( poly3d.is("Circle3d") ) return this.overlapsCircle3d(poly3d);
    if ( poly3d.is("Polygons3d") ) {
      // Early exit if polygon is empty
      if ( !poly3d.polygons.length) return false;

      // Test 1: AABB axes. (Polygon bounding box.)
      if ( !poly3d.aabb.overlapsAABB(this) ) return false;

      for ( const poly of poly3d.polygons ) {
        if ( this.overlapsConvexPolygon3d(poly) ) return true;
      }
      return false;
    }

    // Early exit if polygon is empty
    if ( !poly3d.points || poly3d.points.length === 0 ) return false;

    // Test if the polygon plane overlaps this box..
    if ( !this.overlapsPlane(poly3d.plane) ) return false;

    // Check if any point is inside the AABB for early exit
    for ( const point of poly3d.iteratePoints() ) {
      if ( this.containsPoint(point) ) return true;
    }

    // Test 1: AABB axes. (Polygon bounding box.)
    if ( !poly3d.aabb.overlapsAABB(this) ) return false;

    // Test 2: Polygon normal.
    if ( checkGap(this, poly3d, poly3d.plane.normal) ) return false;

    // Test 3: Edge cross products.
    // Test axis = Cross(PolygonEdge, BoxAxis) for all combinations.
    // BoxAxes are X(1,0,0), Y(0,1,0), Z(0,0,1).
    const [axis, edgeDir] = tmpPoints;
    for ( const edge of poly3d.iterateEdges() ) {
      edge.b.subtract(edge.a, edgeDir);

      // Cross with X axis (1, 0, 0) -> result is (0, edge.z, -edge.y)
      if ( checkGap(this, poly3d, axis.set(0, -edgeDir.z, edgeDir.y)) ) return false;

      // Cross with Y axis (0, 1, 0) -> result is (-edge.z, 0, edge.x)
      if ( checkGap(this, poly3d, axis.set(edgeDir.z, 0, -edgeDir.x)) ) return false;

      // Cross with Z axis (0, 0, 1) -> result is (edge.y, -edge.x, 0)
      if ( checkGap(this, poly3d, axis.set(-edgeDir.y, edgeDir.x, 0)) ) return false;
    }

    // If no separating axis found, they overlap.
    return true;
  }

  // Helper method to project both shapes onto an axis and check for overlap
  overlapsOnAxis(poly3d, axis) {
    let minA = Number.POSITIVE_INFINITY;
    let maxA = Number.NEGATIVE_INFINITY;
    let minB = Number.POSITIVE_INFINITY;
    let maxB = Number.NEGATIVE_INFINITY;

    // Project AABB onto the axis
    // Implementation depends on how you want to handle the AABB projection
    // This is a simplified version
    const aabbVertices = this.iterateVertices();
    for (const v of aabbVertices) {
        const proj = v.dot(axis);
        minA = Math.min(minA, proj);
        maxA = Math.max(maxA, proj);
    }

    // Project polygon onto the axis
    for (const point of poly3d.points) {
        const proj = point.dot(axis);
        minB = Math.min(minB, proj);
        maxB = Math.max(maxB, proj);
    }

    // Check for overlap
    return !(maxA < minB || maxB < minA);
  }

  overlapsCircle3d(circle3d) {
    const { center, plane } = circle3d;

    // If the circle center is within the box, we can return early.
    if ( this.containsPoint(center) ) return true;

    // Test if the polygon plane overlaps this box.
    // Optional, but may be preferable to check first.
    if ( !this.overlapsPlane(circle3d.plane) ) return false;

    const EPSILON = 1e-06;
    const AXES = ["x", "y", "z"];
    const r = circle3d.radius.x;
    const n = plane.normal;
    const { min, max } = this;
    const pt = tmpPoints[0];

    // Set pt to the box point for lambda; return its signed distance from the circle's plane.
    const offset = lambda => {
      let sum = 0;
      for ( const a of AXES ) {
        pt[a] = Math.clamp(center[a] + (lambda * n[a]), min[a], max[a]);
        sum += n[a] * (pt[a] - center[a]);
      }
      return sum;
    };

    // Find the tightest pair of bends that bracket offset == 0.
    let lo = Number.NEGATIVE_INFINITY;
    let hi = Number.POSITIVE_INFINITY;
    let gLo;
    let gHi;
    for ( const a of AXES ) {
      if ( !n[a] ) continue;
      for ( const bound of [min[a], max[a]] ) {
        const lambda = (bound - center[a]) / n[a];
        const g = offset(lambda);
        if ( g.almostLessThan(0, EPSILON) && lambda > lo ) { lo = lambda; gLo = g; }
        if ( g.almostGreaterThan(0, EPSILON) && lambda < hi ) { hi = lambda; gHi = g; }
      }
    }
    if ( gLo === undefined || gHi === undefined ) return false; // Plane misses the box.

    let lambda;
    if ( gLo.almostEqual(0, EPSILON) ) lambda = lo;
    else if ( gHi.almostEqual(0, EPSILON) ) lambda = hi;
    else lambda = lo - ((gLo * (hi - lo)) / (gHi - gLo));
    offset(lambda);
    return Point3d.distanceSquaredBetween(pt, center) <= (r * r) + EPSILON;
  }

  // ----- NOTE: Iteration ----- //

  /**
   * @param {Point3d} [outPoint]
   * @returns {outPoint}
   */
  *iterateVertices(outPoint) {
    outPoint ??= new this.constructor.POINT_CLASS();
    const pts = [this.min, this.max];
    for ( const xType of pts ) {
      for ( const yType of pts ) {
        for ( const zType of pts) {
          yield outPoint.set(xType.x, yType.y, zType.z);
        }
      }
    }
  }

  // ----- NOTE: Projection and transform ----- //

  /**
   * Transform using a 4x4 matrix.
   * @param {Matrix<4x4>} M
   * @param {AABB3d} out
   * @returns {AABB3d}
   */
  transform(M, out) {
    const { min, max } = this;

    // Generate all 8 points of the current AABB.
    const corners = [
      tmpPoints[0].set(min.x, min.y, min.z),
      tmpPoints[1].set(min.x, min.y, max.z),
      tmpPoints[2].set(min.x, max.y, min.z),
      tmpPoints[3].set(min.x, max.y, max.z),
      tmpPoints[4].set(max.x, min.y, min.z),
      tmpPoints[5].set(max.x, min.y, max.z),
      tmpPoints[6].set(max.x, max.y, min.z),
      tmpPoints[7].set(max.x, max.y, max.z),
    ];

    // Transform each corner using the matrix.
    corners.forEach(pt => M.multiplyPoint3d(pt, pt));

    // Build the new axis-aligned bounds.
    return this.constructor.fromPoints(corners, out);
  }

}

// Helper functions.

/**
 * Tests if two intervals overlap.
 * @param {AABB3d|AABB2d} aabb
 * @param {Polygon3d|PIXI.Polygon} polygon
 * @param {Point3d|PIXI.Point} axis
 * @returns {boolean} True if there is a gap (separating axis).
 */
function checkGap(aabb, polygon, axis) {
  // Ignore zero-length axes (can happen with parallel cross products)
  if ( axis.dot(axis).almostEqual(0) ) return false;

  const aabbInt = aabb.projectOntoAxis(axis);
  const polyInt = projectPolygon(polygon, axis);

  // If there is a gap, return true (found a separating axis)
  return (aabbInt.min > polyInt.max || polyInt.min > aabbInt.max);
}

/**
 * Projects a Polygon3d onto an axis and returns the [min, max] interval.
 * @param {Polygon3d|PIXI.Polygon} polygon
 * @param {Point3d|PIXI.Point} axis
 * @returns {object}
 *   - @prop {number} min
 *   - @prop {number} max
 */
function projectPolygon(polygon, axis) {
  let min = Infinity;
  let max = -Infinity;
  polygon.iteratePoints().forEach(pt => {
    const val = pt.dot(axis);
    min = Math.min(min, val);
    max = Math.max(max, val);
  });
  return { min, max };
}

