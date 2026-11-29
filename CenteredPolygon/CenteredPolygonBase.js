/* globals
PIXI
*/
"use strict";

const tmpPt = new PIXI.Point();

/**
 * Base class to be extended by others.
 * Follows the approach of Drawing and RegularPolygon class.
 * Polygon has a set of points centered around origin 0, 0.
 * Polygon is treated as closed.
 *
 * The constructor accepts the same arguments as PIXI.Polygon: Cartesian points of the
 * unrotated shape. The origin is set to the centroid of those points, and the fixed points
 * are stored relative to that origin. Use static factory methods for other inputs.
 */
export class CenteredPolygonBase extends PIXI.Polygon {

  /** @type {string} */
  static TYPE = "CenteredPolygonBase";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE];

  /** @type {PIXI.Point[]} */
  _fixedPoints = [];

  /** @type {number[]} */
  _points = [];

  /**
   * Constructor:
   * @param {...(number|Point)|number[]|Point[]} points   Same forms as PIXI.Polygon:
   *   (x0, y0, x1, y1, ...), ([x0, y0, ...]), (pt0, pt1, ...), or ([pt0, pt1, ...])
   */

  // ----- NOTE: Getters/setters ----- //

  /** @type {PIXI.Point|undefined} */
  #origin;

  /** @type {boolean} */
  #originSet = false;

  /** @type {PIXI.Point} */
  get origin() {
    // With the points array set, can calculate the center and the fixed points.
    if ( !this.#originSet ) {
      this.#origin.copyFrom(this.center);
      this.#originSet = true;
    }
    return this.#origin;
  }

  /**
   * Setting the origin invalidates the fixed points and sets a new rotation
   * point for the cartesian points.
   */
  set origin(value) {
    if ( this.#origin.almostEqual(value) ) return;
    modifyPointsArray(this._fixedPoints, 0);
    this.#origin.copyFrom(value);
    this.#originSet = true;
  }

  /** @type {number} */
  #rotation = 0;

  /** @type {number} */
  get rotation() { return this.#rotation; }

  set rotation(value) {
    this.#rotation = Math.normalizeDegrees(value);
    this.#radians = Math.toRadians(this.#rotation);
    this._clearCache();
  }

  /** @type {number} */
  #radians = 0;

  /** @type {number} */
  get radians() { return this.#radians; }

  set radians(value) {
    this.#radians = Math.normalizeRadians(value);
    this.#rotation = Math.normalizeDegrees(Math.toDegrees(value));
    this._clearCache();
  }

  /** @type {number[]} Flattened points, to match PIXI.Polygon.points */
  get points() {
    // If there are fixed points, these control.
    const n = this._fixedPoints.length * 2;
    if ( n !== this._points.length ) this.#generateCartesianPoints();
    return this._points;
  }

  /**
   * Called from the PIXI.Polygon constructor.
   * @param {number[]|PIXI.Point[]} value
   * @type {PIXI.Point[]}
   */
  set points(value) {
    if ( !value.length ) {
      this._points.length = 0;
      this._fixedPoints.length = 0;
      return;
    }

    if ( Number.isNumeric(value[0]) ) this._points = value;
    else if ( value[0].is && value[0].is(PIXI.Point.TYPE) ) this._points = PIXI.Point.flatMapPoints(value);
    else {
      console.error("CenteredPolygonBase|Points must be array of either numbers or PIXI.Points.");
      return;
    }
  }

  get fixedPoints() {
    if ( this._fixedPoints.length === this._points.length ) return this._fixedPoints;

    // If there are fixed points, these control. If no fixed points, generate from points.
    if ( !this._fixedPoints.length ) this._generateFixedPoints();
    return this._fixedPoints;
  }

  /**
   * Generate fixed points from the existing flat points array.
   */
  _generateFixedPoints() {
    const n = Math.round(this._points.length * 0.5);
    modifyPointsArray(this._fixedPoints, n);
    for ( let i = 0, j = 0; i < n; i += 1 ) {
      tmpPt.set(this._points[j++], this._points[j++]);
      this.fromCartesianCoords(tmpPt, this._fixedPoints[i]);
    }
  }

  /**
   * Generate cartesian flat points from existing fixed points array.
   * Inverse of _generateFixedPoints
   */
  #generateCartesianPoints() {
    const n = this._fixedPoints.length * 2;
    this._points.length = n;
    for ( let i = 0, j = 0; i < n; i += 1 ) {
      this.toCartesianCoords(this._fixedPoints[i], tmpPt);
      this._points[j++] = tmpPt.x;
      this._points[j++] = tmpPt.y;
    }
  }

  // ----- NOTE: Methods ----- //

  /**
   * For compatibility with Ellipse.
   * Convert this shape to a PIXI.Polygon
   * @returns {PIXI.Polygon}
   */
  toPolygon() { return this; }

  /**
   * Copy this shape, retaining its class.
   * @returns {CenteredPolygonBase}
   */
  clone() {
    const out = super.clone();
    return out._copyFrom(this);
  }

  /**
   * Copy the properties of another shape of the same class into this one.
   * Child classes with additional properties should extend this.
   * @param {CenteredPolygonBase} other
   */
  _copyFrom(other) {
    this._origin ??= new PIXI.Point();
    other._origin ??= new PIXI.Point();
    this._origin.copyFrom(other._origin);
    this.rotation = other.rotation;

    const n = other.fixedPoints.length;
    modifyPointsArray(this._fixedPoints, n);
    for ( let i = 0; i < n; i += 1 ) this._fixedPoints[i].copyFrom(other._fixedPoints[i]);

    this._isPositive = other._isPositive;
    return this;
  }

  /**
   * Shift this polygon to a new position.
   * @param {PIXI.Point} delta   Change in x and y position
   * @returns {CenteredPolygonBase}    This polygon
   */
  translate(delta) {
    this._origin ??= new PIXI.Point();
    this._origin.add(delta, this._origin);
    return this;
  }


  /**
   * Generate the points that represent this shape as a polygon in Cartesian space.
   * @return {number[]}
   */
  _generatePoints() {
    return PIXI.Point.flatMapPoints(this.fixedPoints, pt => this.toCartesianCoords(pt));
  }

  /**
   * Generate the bounding box (in Cartesian coordinates)
   * @returns {PIXI.Rectangle}
   */
  getBounds() {
    // Find the min and max x,y points
    const pts = this.points;
    const ln = pts.length;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for ( let i = 0; i < ln; i += 2 ) {
      const x = pts[i];
      const y = pts[i + 1];
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }

    return new PIXI.Rectangle(minX, minY, maxX - minX, maxY - minY);
  }

  /**
   * Shift from cartesian coordinates to the shape space.
   * @param {Point} a
   * @param {PIXI.Point} [outPoint] A point-like object to store the result.
   * @returns {PIXI.Point}
   */
  fromCartesianCoords(a, outPoint) {
    this._origin ??= new PIXI.Point();
    outPoint = a.subtract(this._origin, outPoint);
    PIXI.Point.rotate(outPoint, -this.radians, outPoint);
    return outPoint;
  }

  /**
   * Shift to cartesian coordinates from the shape space.
   * @param {Point} a
   * @param {PIXI.Point} [outPoint] A point-like object to store the result.
   * @returns {PIXI.Point}
   */
  toCartesianCoords(a, outPoint) {
    this._origin ??= new PIXI.Point();
    outPoint = PIXI.Point.rotate(a, this.radians, outPoint);
    outPoint.add(this._origin, outPoint);
    return outPoint;
  }
}

/**
 * For a given points array, make its length equal to n, adding points where needed.
 * Releases points not needed.
 * @param {PIXI.Point[]} arr    Current point array
 * @param {number} n            Number of points desired
 * @returns {PIXI.Point[n]} The modified point array
 */
function modifyPointsArray(arr, n = arr.length) {
  const currLength = arr.length;
  if ( currLength === n ) return arr;
  if ( currLength > n ) {
    // Remove excess points.
    for ( let i = n; i < currLength; i += 1 ) arr[i].release();
    arr.length = n;
  } else {
    // Add extra points: currLength < n.
    const numNeeded = n - currLength;
    arr.push(PIXI.Point.createN(numNeeded));
  }
  return arr;
}
