/* globals
*/
"use strict";

import { AnchoredQuad } from "./AnchoredQuad.js";

/* Testing
AnchoredRectangle = CONFIG.GeometryLib.lib.AnchoredPolygon.AnchoredRectangle
Draw = CONFIG.GeometryLib.lib.Draw

[d] = canvas.drawings.placeables
rect = AnchoredRectangle.fromDrawing(d)
Draw.shape(rect, { color: Draw.COLORS.red })

// Turn about the top-left corner.
rect = AnchoredRectangle.fromDimensions({ x: 100, y: 50 }, 40, 20, { rotation: 90, anchor: { x: 80, y: 40 } })
*/

/**
 * An AnchoredQuad whose corners always form a rectangle.
 *
 * Points that are assigned must form a rectangle, or an error is thrown. Because rotation is applied
 * after scaling, rotating, scaling, and moving the anchor all keep it a rectangle.
 *
 * Unlike other AnchoredPolygons, assigning points sets the rotation to the angle of the first edge, so
 * that the platonic points are axis-aligned. Then width and height are the first and second edges, scaled.
 * Rotation is therefore the orientation of the rectangle.
 */
export class AnchoredRectangle extends AnchoredQuad {

  /** @type {string} */
  static TYPE = "AnchoredRectangle";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY];

  // ----- NOTE: Static factory methods ----- //

  /**
   * Construct a rectangle from its center and dimensions.
   * @param {Point} origin    Center of the rectangle
   * @param {number} width    Length of the sides in the X direction, before rotation
   * @param {number} height   Length of the sides in the Y direction, before rotation
   * @param {object} [options]
   * @param {number} [options.rotation=0]   Rotation in degrees
   * @param {Point} [options.anchor]        Point to rotate about. Defaults to the center.
   *   The rectangle is placed unrotated at origin and then turned about this point.
   * @returns {AnchoredRectangle}
   */
  static fromDimensions(origin, width, height, { rotation = 0, anchor } = {}) {
    const w1_2 = width * 0.5;
    const h1_2 = height * 0.5;
    const { x, y } = origin;
    const out = new this(
      x - w1_2, y - h1_2,
      x + w1_2, y - h1_2,
      x + w1_2, y + h1_2,
      x - w1_2, y + h1_2
    );
    if ( anchor ) out.anchor = anchor;
    out.rotation = rotation;
    return out;
  }

  /**
   * Construct a rectangle from a PIXI.Rectangle.
   * @param {PIXI.Rectangle} rect
   * @param {object} [options]
   * @param {number} [options.rotation=0]   Rotation in degrees
   * @param {Point} [options.anchor]        Point to rotate about. Defaults to the center.
   * @returns {AnchoredRectangle}
   */
  static fromPIXIRectangle(rect, { rotation = 0, anchor } = {}) {
    const { x, y, width, height } = rect;
    const origin = { x: x + (width * 0.5), y: y + (height * 0.5) };
    return this.fromDimensions(origin, width, height, { rotation, anchor });
  }

  /**
   * Construct a rectangle that follows a rectangular Drawing.
   * @param {Drawing} drawing
   * @returns {AnchoredRectangle}
   */
  static fromDrawing(drawing) {
    const { x, y, rotation, shape } = drawing.document;
    const { width, height } = shape;
    const origin = { x: x + (width * 0.5), y: y + (height * 0.5) };
    const out = this.fromDimensions(origin, width, height, { rotation });
    out._drawing = drawing; // For debugging
    return out;
  }

  // ----- NOTE: Dimensions ----- //

  /**
   * Length of the first edge. Setting it changes the scaling, keeping the anchor.
   * @type {number}
   */
  get width() {
    const p = this.platonicPoints;
    return p.length ? Math.abs(this.scaling.x) * Math.hypot(p[2] - p[0], p[3] - p[1]) : 0;
  }

  set width(value) {
    const p = this.platonicPoints;
    const base = p.length ? Math.hypot(p[2] - p[0], p[3] - p[1]) : 0;
    if ( !base ) throw new Error(`${this.constructor.name}|Cannot set the width of a rectangle with no width.`);
    const { x, y } = this.scaling;
    this.scaling = { x: Math.sign(x) * value / base, y };
  }

  /**
   * Length of the second edge. Setting it changes the scaling, keeping the anchor.
   * @type {number}
   */
  get height() {
    const p = this.platonicPoints;
    return p.length ? Math.abs(this.scaling.y) * Math.hypot(p[4] - p[2], p[5] - p[3]) : 0;
  }

  set height(value) {
    const p = this.platonicPoints;
    const base = p.length ? Math.hypot(p[4] - p[2], p[5] - p[3]) : 0;
    if ( !base ) throw new Error(`${this.constructor.name}|Cannot set the height of a rectangle with no height.`);
    const { x, y } = this.scaling;
    this.scaling = { x, y: Math.sign(y) * value / base };
  }

  /**
   * Area of the rectangle.
   * @type {number}
   */
  get area() { return this.width * this.height; }

  // ----- NOTE: Methods ----- //

  /**
   * @param {number[]} flat
   * @returns {number[]}
   * @throws {Error} If the points do not form a rectangle
   */
  _normalizePoints(flat) {
    const pts = super._normalizePoints(flat);
    if ( pts.length && !isRectangle(pts) ) throw new Error(`${this.constructor.name}|Points do not form a rectangle.`);
    return pts;
  }

  /**
   * Align the platonic points with the axes by using the angle of the first edge.
   * @param {number[]} flat
   * @returns {number}
   */
  _baselineRadians(flat) {
    if ( flat.length < 8 ) return 0;
    const e1x = flat[2] - flat[0];
    const e1y = flat[3] - flat[1];
    if ( e1x || e1y ) return Math.atan2(e1y, e1x);

    // The first edge has no length. Use the second.
    const e2x = flat[4] - flat[2];
    const e2y = flat[5] - flat[3];
    if ( e2x || e2y ) return Math.atan2(e2y, e2x) - (Math.PI * 0.5);
    return 0;
  }
}

/**
 * Test whether 4 points, in perimeter order, form a rectangle.
 * A parallelogram has diagonals that share a midpoint; a rectangle also has a right angle.
 * @param {number[]} p    Flat array of 8 numbers
 * @returns {boolean}
 */
function isRectangle(p) {
  const midACx = (p[0] + p[4]) * 0.5;
  const midACy = (p[1] + p[5]) * 0.5;
  const midBDx = (p[2] + p[6]) * 0.5;
  const midBDy = (p[3] + p[7]) * 0.5;
  if ( Math.abs(midACx - midBDx) > 1e-6 || Math.abs(midACy - midBDy) > 1e-6 ) return false;

  const e1x = p[2] - p[0];
  const e1y = p[3] - p[1];
  const e2x = p[4] - p[2];
  const e2y = p[5] - p[3];
  const dot = (e1x * e2x) + (e1y * e2y);
  return Math.abs(dot) <= 1e-6 * Math.max(1, Math.hypot(e1x, e1y) * Math.hypot(e2x, e2y));
}