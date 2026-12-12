/* globals
PIXI
*/
"use strict";

import { MatrixFloat64 } from "../Matrix.js";
import { buildModelMatrixClass } from "../ModelMatrix.js";

/**
 * Model matrix with double precision, so that polygon points do not drift when the anchor is moved repeatedly.
 * The model is: (point + anchor) * scale * rotation * translation.
 */
const PolygonModelMatrix = buildModelMatrixClass({
  dims: 3,
  matrixClass: MatrixFloat64,
  anchor: true,
  inverse: true,
});

/* Testing
AnchoredPolygon = CONFIG.GeometryLib.lib.AnchoredPolygon.AnchoredPolygon
Draw = CONFIG.GeometryLib.lib.Draw

poly = new AnchoredPolygon(0, 0, 100, 0, 100, 50, 0, 50)
poly.anchor                  // Center, {x: 50, y: 25}
poly.rotation = 30           // Turns about the anchor; points are recalculated when next requested
poly.scaling = { x: 2, y: 1 }
Draw.shape(poly, { color: Draw.COLORS.red })

poly.anchor = { x: 0, y: 0 } // Polygon does not move; later rotation and scaling use the new anchor
poly.rotation = 60
poly.translation = { x: 200, y: 200 } // Moves the polygon so that the anchor is here
*/

/**
 * Polygon that keeps its shape as "platonic" points plus a 4x4 model matrix, using ModelMatrix.
 *
 *   cartesian points = platonic points * model matrix
 *
 * The model matrix is: (point + anchor) * scale * rotation * translation. The ModelMatrix anchor is
 * the negative of the pivot, in platonic space; the ModelMatrix translation is where the pivot sits on the
 * canvas. This polygon's anchor is that canvas location.
 *
 * The constructor takes the same arguments as PIXI.Polygon. Assigning the points (including in the
 * constructor) makes the anchor the polygon's centroid, unless the anchor was set explicitly, and resets
 * rotation to 0 and scaling to 1. The platonic points are then the points multiplied by the inverse matrix,
 * which makes them the points as assigned. They do not change again until points are assigned.
 *
 * - anchor: Location the shape rotates and scales about. Setting it does not move the polygon;
 *   only the ModelMatrix anchor and translation change.
 * - rotation, radians, scaling: Change the matrix.
 * - translation: Location of the anchor. Setting it moves the polygon.
 *
 * Polygon points are calculated only when requested, from the platonic points and the matrix, by comparing
 * the model's dataVersion. The points array is updated in place. Do not edit it; assign to points instead.
 * Operations that edit the points (scale, centerScale, transform, clean) also assign points, which
 * resets rotation and scaling.
 *
 * Matrices are GeometryLib Matrix objects in row-major order, multiplying row vectors: [x, y, 0, 1] * M.
 */
export class AnchoredPolygon extends PIXI.Polygon {

  /** @type {string} */
  static TYPE = "AnchoredPolygon";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE];

  // ----- NOTE: Private state ----- //
  // These fields do not exist until the PIXI.Polygon constructor returns.

  /** @type {number[]} Flat points, in the frame the points were assigned in; before rotation and scaling. */
  #platonic = [];

  /** @type {number[]} Flat cartesian points; kept as the same array and updated in place. */
  #points = [];

  /** @type {number} Model dataVersion that the cartesian points reflect. */
  #pointsVersion = -1;

  /** @type {PolygonModelMatrix} */
  #model = PolygonModelMatrix.create();

  /** @type {PIXI.Point} Canvas location of the anchor. Copy of the model translation; avoids pooled points. */
  #anchor = new PIXI.Point();

  /** @type {boolean} True if the user chose the anchor, so assigning points will not re-center it. */
  #anchorIsCustom = false;

  /** @type {number} */
  #rotation = 0;

  /** @type {number} */
  #radians = 0;

  /** @type {number} */
  #sx = 1;

  /** @type {number} */
  #sy = 1;

  /**
   * @param {...(number|Point)|number[]|Point[]} points   Same forms as PIXI.Polygon:
   *   (x0, y0, x1, y1, ...), ([x0, y0, ...]), (pt0, pt1, ...), or ([pt0, pt1, ...])
   */
  constructor(...points) {
    super(...points);

    // PIXI.Polygon handed the normalized points to the points setter, which could only hold them.
    const pending = this._pendingPoints ?? [];
    delete this._pendingPoints;
    this.#assign(pending);
  }

  // ----- NOTE: Static factory methods ----- //

  /**
   * Construct a polygon from a PIXI.Polygon.
   * @param {PIXI.Polygon} poly
   * @returns {AnchoredPolygon}
   */
  static fromPIXIPolygon(poly) { return new this(poly.points); }

  /**
   * Construct a polygon that follows a polygon Drawing.
   * @param {Drawing} drawing
   * @returns {AnchoredPolygon}
   */
  static fromDrawing(drawing) {
    const { x, y, shape, rotation } = drawing.document;
    const { points, width, height } = shape;
    const ln = points.length;
    const pts = Array(ln);
    for ( let i = 0; i < ln; i += 2 ) {
      pts[i] = points[i] + x;
      pts[i + 1] = points[i + 1] + y;
    }

    // Drawings rotate about the center of their bounds.
    const out = new this(pts);
    out.anchor = { x: x + (width * 0.5), y: y + (height * 0.5) };
    out.rotation = rotation;
    out._drawing = drawing; // For debugging
    return out;
  }

  // ----- NOTE: Points ----- //

  /**
   * Flattened cartesian points, to match PIXI.Polygon.points.
   * Recalculated, in place, from the platonic points and the matrix only if something has changed.
   * @type {number[]}
   */
  get points() {
    if ( !(#model in this) ) return this._pendingPoints ?? []; // Called during the PIXI.Polygon constructor.
    if ( this.#pointsVersion !== this.#model.dataVersion ) this.#refreshPoints();
    return this.#points;
  }

  /**
   * Replace the points. Resets rotation to 0 and scaling to 1. The anchor stays where it is if it was
   * set explicitly; otherwise, it becomes the centroid of the new points.
   * Called from the PIXI.Polygon constructor, before the private fields exist.
   * @param {number[]|Point[]} value
   * @throws {Error} If a subclass rejects the points; the polygon is then left unchanged
   */
  set points(value) {
    const flat = toFlatArray(value);
    if ( !(#model in this) ) { // Called by the PIXI.Polygon constructor.
      this._pendingPoints = flat;
      return;
    }
    this.#assign(flat);
  }

  /**
   * Points relative to the anchor, before rotation and scaling. Do not edit.
   * @type {number[]}
   */
  get platonicPoints() { return this.#platonic; }

  /**
   * Hook for child classes: check or adjust the points before they are accepted.
   * Must not use private fields of the child class, as it may run during construction.
   * @param {number[]} flat   A copy of the points that may be returned or changed
   * @returns {number[]}
   * @throws {Error}
   */
  _normalizePoints(flat) { return flat; }

  /**
   * Hook for child classes: the rotation, in radians, that the platonic points should be expressed in
   * when new points are assigned.
   * @param {number[]} _flat   The normalized points
   * @returns {number}
   */
  _baselineRadians(_flat) { return 0; }

  /**
   * Take new points, resetting the matrix and recalculating the platonic points.
   * @param {number[]} raw
   */
  #assign(raw) {
    const flat = this._normalizePoints(raw); // May throw before anything changes.
    const anchor = this.#anchorIsCustom ? this.#anchor : centroid(flat);
    this.#anchor.set(anchor.x, anchor.y);
    this.#setRadians(this._baselineRadians(flat));
    this.#sx = 1;
    this.#sy = 1;

    // The pivot is the anchor, so platonic points are the points before rotation about the anchor.
    const mm = this.#model;
    mm.rotation = { z: this.#radians };
    mm.scale = { x: 1, y: 1 };
    this.#pivotAt(this.#anchor.x, this.#anchor.y, this.#anchor.x, this.#anchor.y);

    // Platonic points are the points multiplied by the inverse matrix.
    // With no rotation, the model matrix is the identity; skip the inversion.
    this.#platonic = this.#radians ? applyMatrix(flat, [], mm.modelInverse) : flat.slice();
    this.#points = flat;
    this.#pointsVersion = mm.dataVersion;
    this._isPositive = undefined;
  }

  /**
   * Calculate the points from the platonic points, in place.
   */
  #refreshPoints() {
    applyMatrix(this.#platonic, this.#points, this.#model.model);
    this.#pointsVersion = this.#model.dataVersion;
  }

  /**
   * Set the model anchor and translation: the pivot, in platonic space, and where it sits on the canvas.
   * @param {number} px   Pivot in platonic space
   * @param {number} py
   * @param {number} cx   Location of the pivot on the canvas
   * @param {number} cy
   */
  #pivotAt(px, py, cx, cy) {
    this.#model.anchor = { x: -px, y: -py };
    this.#model.translation = { x: cx, y: cy };
  }

  // ----- NOTE: Matrix ----- //

  /**
   * Model matrix: platonic points to cartesian points. Do not edit.
   * @type {Matrix}
   */
  get matrix() { return this.#model.model; }

  /**
   * Inverse of the model matrix: cartesian points to platonic points. Do not edit.
   * @type {Matrix}
   */
  get inverseMatrix() { return this.#model.modelInverse; }

  // ----- NOTE: Anchor ----- //

  /**
   * Point that the polygon rotates and scales about. Defaults to the centroid of the points.
   * Returns a copy. Setting it does not move the polygon; the matrix and platonic points are adjusted.
   * Set to null or undefined to return to the centroid.
   * @type {PIXI.Point}
   */
  get anchor() { return new PIXI.Point(this.#anchor.x, this.#anchor.y); }

  set anchor(value) {
    const { x, y } = value ?? centroid(this.points);
    const [px, py] = applyMatrix([x, y], [], this.#model.modelInverse); // Where the new anchor is in platonic space
    this.#pivotAt(px, py, x, y); // The polygon points do not change.
    this.#anchor.set(x, y);
    this.#anchorIsCustom = value != null;
  }

  // ----- NOTE: Rotation, scaling, translation ----- //

  /**
   * Rotation about the anchor, in degrees.
   * @type {number}
   */
  get rotation() { return this.#rotation; }

  set rotation(value) {
    this.#rotation = Math.normalizeDegrees(value);
    this.#radians = Math.toRadians(this.#rotation);
    this.#model.rotation = { z: this.#radians };
  }

  /**
   * Rotation about the anchor, in radians.
   * @type {number}
   */
  get radians() { return this.#radians; }

  set radians(value) {
    this.#setRadians(value);
    this.#model.rotation = { z: this.#radians };
  }

  /**
   * @param {number} radians
   */
  #setRadians(radians) {
    this.#radians = Math.normalizeRadians(radians);
    this.#rotation = Math.normalizeDegrees(Math.toDegrees(this.#radians));
  }

  /**
   * Scaling about the anchor, applied before rotation.
   * Returns a copy. May be set to a number, for uniform scaling, or to an object with x and y.
   * @type {PIXI.Point}
   */
  get scaling() { return new PIXI.Point(this.#sx, this.#sy); }

  set scaling(value) {
    const sx = typeof value === "number" ? value : value.x;
    const sy = typeof value === "number" ? value : value.y;
    if ( !Number.isFinite(sx) || !Number.isFinite(sy) || !sx || !sy ) {
      throw new RangeError(`${this.constructor.name}|Scaling must be finite and not zero.`);
    }
    this.#sx = sx;
    this.#sy = sy;
    this._isPositive = undefined;
    this.#model.scale = { x: sx, y: sy };
  }

  /**
   * Location of the anchor. Returns a copy. Setting it moves the polygon, with the anchor,
   * and does not change rotation or scaling. Compare to anchor, which does not move the polygon.
   * @type {PIXI.Point}
   */
  get translation() { return new PIXI.Point(this.#anchor.x, this.#anchor.y); }

  set translation(value) {
    this.#anchor.set(value.x, value.y);
    this.#model.translation = { x: value.x, y: value.y };
  }

  // ----- NOTE: Methods ----- //

  /**
   * Copy this shape, retaining its class.
   * @returns {AnchoredPolygon}
   */
  clone() {
    const out = new this.constructor();
    return out._copyFrom(this);
  }

  /**
   * Copy the state of another shape of the same class into this one.
   * Child classes with additional state should extend this.
   * @param {AnchoredPolygon} other
   * @returns {this}
   */
  _copyFrom(other) {
    this.#platonic = other.#platonic.slice();
    this.#anchor.copyFrom(other.#anchor);
    this.#anchorIsCustom = other.#anchorIsCustom;
    this.#rotation = other.#rotation;
    this.#radians = other.#radians;
    this.#sx = other.#sx;
    this.#sy = other.#sy;
    other.#model.clone(this.#model);
    this.#model.dirty = true; // ModelMatrix#clone does not mark the copy as changed.
    this.#points = [];
    this.#pointsVersion = -1;
    this.closeStroke = other.closeStroke;
    this._isPositive = other._isPositive;
    return this;
  }

  /**
   * Shift this polygon in the x and y direction by moving the anchor. Same signature as other polygons.
   * @param {number} dx                 Movement in the x direction
   * @param {number} dy                 Movement in the y direction
   * @param {PIXI.Polygon} [out]        Polygon to receive the result; may be this polygon
   * @returns {PIXI.Polygon}            New polygon unless out was provided
   */
  translate(dx, dy, out) {
    if ( out && out.constructor !== this.constructor ) {
      return this._editCopy(poly => poly.translate(dx, dy, poly), out);
    }
    out ??= this.clone();
    if ( out !== this ) out._copyFrom(this);
    const { x, y } = out.translation;
    out.translation = { x: x + dx, y: y + dy };
    return out;
  }

  /**
   * Scale about 0,0. Assigns the points, which resets rotation and scaling.
   * @param {number} scaleX
   * @param {number} scaleY
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  scale(scaleX, scaleY, out) {
    return this._editCopy(poly => poly.scale(scaleX, scaleY, poly), out);
  }

  /**
   * Scale about the center. Assigns the points, which resets rotation and scaling.
   * @param {number} [scaleX=1]
   * @param {number} [scaleY=1]
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  centerScale(scaleX = 1, scaleY = 1, out) {
    return this._editCopy(poly => poly.centerScale(scaleX, scaleY, poly), out);
  }

  /**
   * Transform by a matrix. Assigns the points, which resets rotation and scaling.
   * @param {Matrix} M
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  transform(M, out) {
    return this._editCopy(poly => poly.transform(M, poly), out);
  }

  /**
   * Remove duplicate and collinear points. Modifies this polygon.
   * Assigns the points, which resets rotation and scaling.
   * @param {object} [options]    See PIXI.Polygon#clean
   * @returns {this}
   */
  clean(options) {
    return this._editCopy(poly => poly.clean(options), this);
  }

  /**
   * Run a points operation on a plain polygon copy, then assign the result using the points setter.
   * @param {function(PIXI.Polygon): void} operation    Modifies the polygon in place
   * @param {PIXI.Polygon} [out]                        Defaults to a copy of this shape
   * @returns {PIXI.Polygon}
   */
  _editCopy(operation, out) {
    const poly = new PIXI.Polygon(this.points.slice());
    operation(poly);
    out ??= this.clone();
    out.points = poly.points;
    return out;
  }
}

// ----- NOTE: Helper functions ----- //

/**
 * Copy points, in whatever form PIXI.Polygon accepts, to a new flat array.
 * @param {number[]|Point[]} value
 * @returns {number[]}
 */
function toFlatArray(value) {
  if ( !value?.length ) return [];
  if ( typeof value[0] === "number" ) return Array.from(value);
  const n = value.length;
  const out = Array(n * 2);
  for ( let i = 0; i < n; i += 1 ) {
    out[i * 2] = value[i].x;
    out[(i * 2) + 1] = value[i].y;
  }
  return out;
}

/**
 * Multiply flat points by the 2d part of a 4x4 matrix, using row-major order and row vectors.
 * @param {number[]} src    Flat points to multiply
 * @param {number[]} dst    Array to store the result; may be the same length or not. Must not be src.
 * @param {Matrix} M
 * @returns {number[]} dst
 */
function applyMatrix(src, dst, M) {
  const { arr } = M;
  const a = arr[0];
  const b = arr[1];
  const c = arr[4];
  const d = arr[5];
  const tx = arr[12];
  const ty = arr[13];
  const ln = src.length;
  dst.length = ln;
  for ( let i = 0; i < ln; i += 2 ) {
    const x = src[i];
    const y = src[i + 1];
    dst[i] = (x * a) + (y * c) + tx;
    dst[i + 1] = (x * b) + (y * d) + ty;
  }
  return dst;
}

/**
 * Area centroid of a polygon. Falls back to the average of the vertices if the area is zero.
 * A repeated closing point is ignored.
 * @param {number[]} flat
 * @returns {{x: number, y: number}}
 */
function centroid(flat) {
  let ln = flat.length - (flat.length % 2);
  if ( ln >= 4 && flat[0] === flat[ln - 2] && flat[1] === flat[ln - 1] ) ln -= 2;
  if ( !ln ) return { x: 0, y: 0 };

  // Work relative to the first point to limit floating point error.
  const x0 = flat[0];
  const y0 = flat[1];
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  let sumX = 0;
  let sumY = 0;
  for ( let i = 0; i < ln; i += 2 ) {
    const j = (i + 2) % ln;
    const ax = flat[i] - x0;
    const ay = flat[i + 1] - y0;
    const bx = flat[j] - x0;
    const by = flat[j + 1] - y0;
    const cross = (ax * by) - (bx * ay);
    area2 += cross;
    cx += (ax + bx) * cross;
    cy += (ay + by) * cross;
    sumX += ax;
    sumY += ay;
  }

  if ( Math.abs(area2) < 1e-8 ) {
    const n = ln * 0.5;
    return { x: x0 + (sumX / n), y: y0 + (sumY / n) };
  }
  return { x: x0 + (cx / (3 * area2)), y: y0 + (cy / (3 * area2)) };
}