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
 *
 * Constructor:
 * new CenteredPolygonBase(...points) takes the same forms as PIXI.Polygon:
 *   (x0, y0, x1, y1, ...), ([x0, y0, ...]), (pt0, pt1, ...), or ([pt0, pt1, ...])
 *
 * The shape is held as Cartesian points (_points), fixed points relative to the unrotated
 * origin (_fixedPoints), or both. Whichever is missing is derived from the other.
 * After editing the points array in place, reassign it (poly.points = poly.points).
 * Likewise, set the origin rather than changing origin.x or origin.y.
 */
export class CenteredPolygonBase extends PIXI.Polygon {

  /** @type {string} */
  static TYPE = "CenteredPolygonBase";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE];

  // _points and _fixedPoints are created by the points setter, which the PIXI.Polygon
  // constructor calls. Do not declare them as class fields; that would erase them after super().

  // ----- NOTE: Getters/setters ----- //

  /** @type {PIXI.Point} */
  #origin = new PIXI.Point();

  /** @type {boolean} */
  #originSet = false;

  /**
   * Center of rotation. Defaults to the centroid of the Cartesian points.
   * @type {PIXI.Point}
   */
  get origin() {
    if ( !this.#originSet && this._points.length ) {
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
    if ( this.#originSet && this.#origin.almostEqual(value) ) return;
    const hasPoints = this.points.length; // Ensure the Cartesian points exist.
    if ( hasPoints ) modifyPointsArray(this._fixedPoints, 0);
    this.#origin.copyFrom(value);
    this.#originSet = true;
  }

  /** @type {number} */
  #rotation = 0;

  /** @type {number} Rotation in degrees */
  get rotation() { return this.#rotation; }

  set rotation(value) {
    const degrees = Math.normalizeDegrees(value);
    this.#changeRotation(degrees, Math.toRadians(degrees));
  }

  /** @type {number} */
  #radians = 0;

  /** @type {number} Rotation in radians */
  get radians() { return this.#radians; }

  set radians(value) {
    const radians = Math.normalizeRadians(value);
    this.#changeRotation(Math.normalizeDegrees(Math.toDegrees(radians)), radians);
  }

  /**
   * Rotate the shape about its origin.
   * @param {number} degrees
   * @param {number} radians
   */
  #changeRotation(degrees, radians) {
    this.fixedPoints; // Derive using the old rotation before it changes.
    this.#rotation = degrees;
    this.#radians = radians;
    this._clearCache();
  }

  /** @type {number[]} Flattened Cartesian points, to match PIXI.Polygon.points */
  get points() {
    if ( !this._points.length && this.fixedPoints.length ) this.#generateCartesianPoints();
    return this._points;
  }

  /**
   * Replace the Cartesian points. The origin is recalculated from them; rotation is retained.
   * Called from the PIXI.Polygon constructor, before any class fields exist.
   * @param {number[]|PIXI.Point[]} value
   */
  set points(value) {
    let points;
    if ( !value.length || Number.isNumeric(value[0]) ) points = value.slice(); // Don't share the caller's array.
    else if ( value[0].is && value[0].is(PIXI.Point.TYPE) ) points = PIXI.Point.flatMapPoints(value, pt => pt);
    else {
      console.error("CenteredPolygonBase|Points must be array of either numbers or PIXI.Points.");
      return;
    }
    this._points = points;
    this._fixedPoints ??= [];
    modifyPointsArray(this._fixedPoints, 0);
    this._isPositive = undefined;
    if ( #originSet in this ) this.#originSet = false; // False only while super() is running.
  }

  /** @type {PIXI.Point[]} Unrotated points, relative to the origin */
  get fixedPoints() {
    if ( !this._fixedPoints.length ) this._generateFixedPoints();
    return this._fixedPoints;
  }

  /**
   * Generate fixed points from the existing flat Cartesian points array.
   */
  _generateFixedPoints() {
    const n = Math.floor(this._points.length * 0.5);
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
    this.#originSet = true; // The current origin positions the fixed points.
    const n = this._fixedPoints.length;
    this._points.length = n * 2;
    for ( let i = 0, j = 0; i < n; i += 1 ) {
      this.toCartesianCoords(this._fixedPoints[i], tmpPt);
      this._points[j++] = tmpPt.x;
      this._points[j++] = tmpPt.y;
    }
  }

  /**
   * Discard the Cartesian points, to be regenerated from the fixed points.
   * Does nothing if there are no fixed points, as the shape would be lost.
   */
  _clearCache() {
    if ( this._fixedPoints.length ) this._points.length = 0;
  }

  /**
   * Replace the shape with points relative to the origin.
   * @param {number[]|Point[]} points   Unrotated points, where 0,0 is the origin
   */
  _setFixedPoints(points) {
    const flat = new PIXI.Polygon(points).points;
    const n = Math.floor(flat.length * 0.5);
    modifyPointsArray(this._fixedPoints, n);
    for ( let i = 0, j = 0; i < n; i += 1 ) this._fixedPoints[i].set(flat[j++], flat[j++]);
    this._points.length = 0;
    this._isPositive = undefined;
  }

  /**
   * Move the shape so that it is centered on a new origin.
   * @param {Point} origin
   */
  _moveTo(origin) {
    this.fixedPoints; // Derive using the old origin before it changes.
    this.#origin.copyFrom(origin);
    this.#originSet = true;
    this._clearCache();
  }

  /**
   * Declare the origin and rotation of the existing Cartesian points, without moving them.
   * @param {Point} origin
   * @param {number} radians
   */
  _setPose(origin, radians) {
    this.#origin.copyFrom(origin);
    this.#originSet = true;
    this.#radians = Math.normalizeRadians(radians);
    this.#rotation = Math.normalizeDegrees(Math.toDegrees(this.#radians));
    modifyPointsArray(this._fixedPoints, 0);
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
    const out = new this.constructor();
    return out._copyFrom(this);
  }

  /**
   * Copy the properties of another shape of the same class into this one.
   * Child classes with additional properties should extend this.
   * @param {CenteredPolygonBase} other
   * @returns {this}
   */
  _copyFrom(other) {
    const points = other.points.slice();
    const fixedPoints = other.fixedPoints;
    this.#origin.copyFrom(other.origin);
    this.#originSet = other.#originSet;
    this.#rotation = other.#rotation;
    this.#radians = other.#radians;

    const n = fixedPoints.length;
    modifyPointsArray(this._fixedPoints, n);
    for ( let i = 0; i < n; i += 1 ) this._fixedPoints[i].copyFrom(fixedPoints[i]);
    this._points = points;

    this.closeStroke = other.closeStroke;
    this._isPositive = other._isPositive;
    return this;
  }

  /**
   * Shift this polygon in the x and y direction. Same signature as other polygons.
   * @param {number} dx                 Movement in the x direction
   * @param {number} dy                 Movement in the y direction
   * @param {PIXI.Polygon} [out]        Polygon to receive the result; may be this polygon
   * @returns {PIXI.Polygon}            New polygon unless out was provided
   */
  translate(dx, dy, out) {
    if ( out && out.constructor !== this.constructor ) {
      return this._editCopy(poly => poly.translate(dx, dy, poly), out);
    }
    const { x, y } = this.origin;
    out ??= this.clone();
    if ( out !== this ) out._copyFrom(this);
    out._moveTo({ x: x + dx, y: y + dy });
    return out;
  }

  /**
   * Scale about 0,0.
   * @param {number} scaleX
   * @param {number} scaleY
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  scale(scaleX, scaleY, out) {
    return this._editCopy(poly => poly.scale(scaleX, scaleY, poly), out);
  }

  /**
   * Scale about the center.
   * @param {number} [scaleX=1]
   * @param {number} [scaleY=1]
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  centerScale(scaleX = 1, scaleY = 1, out) {
    return this._editCopy(poly => poly.centerScale(scaleX, scaleY, poly), out);
  }

  /**
   * Transform by a matrix.
   * @param {Matrix} M
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  transform(M, out) {
    return this._editCopy(poly => poly.transform(M, poly), out);
  }

  /**
   * Remove duplicate and collinear points. Modifies this polygon.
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
    out._isPositive = undefined;
    return out;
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
    outPoint ??= PIXI.Point.tmp;
    const { x, y } = this.origin;
    outPoint.set(a.x - x, a.y - y);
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
    outPoint = PIXI.Point.rotate(a, this.radians, outPoint);
    outPoint.add(this.origin, outPoint);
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
    arr.push(...PIXI.Point.createN(numNeeded));
  }
  return arr;
}