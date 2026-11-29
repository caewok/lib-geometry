/* globals
PIXI
*/
"use strict";

import { CenteredPolygonBase } from "./CenteredPolygonBase.js";

/* Testing
api = game.modules.get('tokenvisibility').api;
drawing = api.drawing

[d] = canvas.drawings.placeables
rect = CenteredRectangle.fromDrawing(d)
pts = [...rect.iteratePoints()]
pts.forEach(pt => api.drawing.drawPoint(pt))

bounds = rect.getBounds()
drawing.drawShape(bounds)
*/

/**
 * Comparable to RegularPolygon and PIXI.Rectangle class, where
 * the Platonic shape is stored at the origin 0, 0 and translated.
 *
 * new CenteredRectangle(...points) takes the four corners, in perimeter order, like PIXI.Polygon.
 * The first edge defines the width and rotation.
 */
export class CenteredRectangle extends CenteredPolygonBase {

  /** @type {string} */
  static TYPE = "CenteredRectangle";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY];

  /** @type {number} */
  #width = 0;

  /** @type {number} */
  #height = 0;

  /**
   * @param {...(number|Point)|number[]|Point[]} points   Four corners, optionally followed by
   *   a repeat of the first. With no points, creates an empty rectangle at 0, 0.
   * @throws {Error} If the points do not form a rectangle
   */
  constructor(...points) {
    super(...points);

    // verifyRectangle will set the width, height, origin, and rotation.
    if ( !this.#verifyRectangle ) throw new Error(`${this.constructor.name} points do not form a rectangle.`);
  }

  /**
   * Verify that the points provided create a valid rectangle.
   * @returns {boolean} True if valid. If true, it will have calculated width and height.
   */
  #verifyRectangle() {
    // Drop a repeated closing point.
    const corners = [...this.iteratePoints()];

    try {
      if ( corners.length === 5 && corners[0].almostEqual(corners[4]) ) {
        const tmp = corners.pop();
        tmp.release();
        this._points.pop();
        this._points.pop();
      }
      if ( corners.length !== 4 ) {
        console.error(`${this.constructor.name}|Requires 4 corners; received ${corners.length}.`);
        return false;
      }

      // A rectangle is a parallelogram (diagonals share a midpoint).
      const [a, b, c, d] = corners;
      using midAC = PIXI.Point.midPoint(a, c);
      using midBD = PIXI.Point.midPoint(b, d);
      if ( !midAC.almostEqual(midBD ) ) {
        console.error(`${this.constructor.name}|Points do not share a midpoint.`);
        return false;
      }
      this.origin = midAC; // Origin will copy this.

      // Requires a right angle.
      using e1 = b.subtract(a);
      using e2 = c.subtract(b);
      this.#width = e1.magnitude();
      this.#height = e2.magnitude();
      if ( Math.abs(e1.dot(e2)) > (1e-06 * Math.max(1, this.#width * this.#height)) ) {
        console.error(`${this.constructor.name}|Points do not form a right angle.`);
        return false;
      }

      // Calculate the rotation, since we have all the preliminary calculations.
      this.radians = this.#width ? Math.atan2(e1.y, e1.x) : (Math.atan2(e2.y, e2.x) - Math.PI_1_2); // -90º

    } finally {
      corners.forEach(pt => pt.release());
    }

    return true;
  }

  // ----- NOTE: Getters/setters ----- //

  /** @type {number} */
  get width() { return this.#width; }

  set width(value) {
    this.#width = value;
    this._fixedPoints = undefined;
    this._clearCache();
  }

  /** @type {number} */
  get height() { return this.#height; }

  set height(value) {
    this.#height = value;
    this._fixedPoints = undefined;
    this._clearCache();
  }

  /** @type {number} */
  get radius() { return Math.hypot(this.width, this.height) / 2; }

  /**
   * Calculate area of the rectangle.
   * @type {number}
   */
  get area() { return this.width * this.height; }


  // ----- NOTE: Static factory methods ----- //

  /**
   * Construct a rectangle from its center and dimensions.
   * @param {Point} origin    Center point of the rectangle
   * @param {number} width    Length of the sides in the X direction, before rotation
   * @param {number} height   Length of the sides in the Y direction, before rotation
   * @param {object} [options]
   * @param {number} [options.rotation=0]   Rotation in degrees
   * @returns {CenteredRectangle}
   */
  static fromDimensions(origin, width, height, { rotation = 0 } = {}) {
    const out = new this();
    out.origin.copyFrom(origin);
    out.width = width;
    out.height = height;
    out.rotation = rotation;
    return out;
  }

  /**
   * Construct a rectangle from its unrotated top-left corner and dimensions.
   * Rotation is about the center, as with a Drawing.
   * @param {Point} leftCorner
   * @param {number} width
   * @param {number} height
   * @param {object} [options]
   * @param {number} [options.rotation=0]   Rotation in degrees
   * @returns {CenteredRectangle}
   */
  static fromLeftCorner(leftCorner, width, height, { rotation = 0 } = {}) {
    const origin = { x: leftCorner.x + (width * 0.5), y: leftCorner.y + (height * 0.5) };
    return this.fromDimensions(origin, width, height, { rotation });
  }

  /**
   * Construct a rectangle that follows a rectangular Drawing.
   * @param {Drawing} drawing
   * @returns {CenteredRectangle}
   */
  static fromDrawing(drawing) {
    const { x, y, rotation, shape } = drawing.document;
    const { width, height } = shape;
    const out = this.fromLeftCorner({ x, y }, width, height, { rotation });
    out._drawing = drawing; // For debugging
    return out;
  }

  /**
   * Construct a rectangle from a PIXI.Rectangle
   * @param {PIXI.Rectangle} rect
   * @param {object} [options]
   * @param {number} [options.rotation=0]   Rotation in degrees, about the center
   * @returns {CenteredRectangle}
   */
  static fromPIXIRectangle(rect, { rotation = 0 } = {}) {
    const { x, y, width, height } = rect;
    return this.fromLeftCorner({ x, y }, width, height, { rotation });
  }

  /**
   * @param {Point} a
   * @param {Point} b
   * @returns {boolean}
   */
  static _almostSamePoint(a, b) {
    return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
  }


  // ----- NOTE: Methods ----- //

  /**
   * @param {CenteredRectangle} other
   */
  _copyFrom(other) {
    super._copyFrom(other);
    this.width = other.width;
    this.height = other.height;
  }

  /**
   * Generate the points of the rectangle using the provided configuration.
   * Simpler and more mathematically precise than the default polygon version.
   * @returns {PIXI.Point[]}
   */
  _generateFixedPoints() {
    const w1_2 = this.width * 0.5;
    const h1_2 = this.height * 0.5;

    return [
      new PIXI.Point(-w1_2, -h1_2),
      new PIXI.Point(w1_2, -h1_2),
      new PIXI.Point(w1_2, h1_2),
      new PIXI.Point(-w1_2, h1_2)
    ];
  }

  /**
   * Generate the points that represent this shape as a polygon in Cartesian space.
   * Axis-aligned cases are handled exactly; the starting corner is always the top-left.
   * @returns {number[]}
   */
  _generatePoints() {
    if ( this.rotation % 90 ) return super._generatePoints();
    const { x, y, width, height } = this.getBounds();
    return [
      x, y,
      x + width, y,
      x + width, y + height,
      x, y + height
    ];
  }

  /**
   * Generate the bounding box (in Cartesian coordinates)
   * @returns {PIXI.Rectangle}
   */
  getBounds() {
    // If an edge is on the bounding box, use it as the border
    const { x, y, width, height, rotation } = this;
    if ( rotation % 90 ) return super.getBounds();

    // At 90º and 270º, the width runs in the Y direction.
    const swap = Boolean(rotation % 180);
    const w = swap ? height : width;
    const h = swap ? width : height;
    return new PIXI.Rectangle(x - (w * 0.5), y - (h * 0.5), w, h);
  }
}
