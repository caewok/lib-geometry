/* globals
PIXI,
foundry
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

import { Pool, PoolableMixin } from "../Pool.js";
import { roundDecimals as roundDecimalsNumber, roundNearWhole as roundNearWholeNumber } from "../util.js";
import { mix } from "../mixwith.js";

export const PATCHES = {};
PATCHES.PIXI = {};

const Poolable = mix(PIXI.Point).with(PoolableMixin);

function onRelease(obj) {
  obj.x = 0;
  obj.y = 0;
}

/**
 * Copy this point, return a new point.
 * @param {PIXI.Point} out    The new point to copy to.
 * @returns {PIXI.Point}
 */
function clone(out) {
  out ??= this.constructor.tmp;
  out.x = this.x;
  out.y = this.y;
  return out;
}


/**
 * Use roundDecimals to round the point coordinates to a certain number of decimals, in place.
 * @param {number} places   Number of decimals places to use when rounding.
 * @returns {this}
 */
function roundDecimals(places = 0) {
  this.x = roundDecimalsNumber(this.x, places);
  this.y = roundDecimalsNumber(this.y, places);
  return this;
}


/**
 * Round the point coordinates that are vary near a whole number, in place.
 * @param {number} [epsilon=1e-08]
 * @returns {this}
 */
function roundNearWhole(epsilon) {
  this.x = roundNearWholeNumber(this.x, epsilon);
  this.y = roundNearWholeNumber(this.y, epsilon);
  return this;
}

/**
 * Construct a PIXI point from any object that has x and y properties.
 * @param {object} obj
 * @returns {PIXI.Point}
 */
function fromObject(obj) {
  const x = obj.x ?? 0;
  const y = obj.y ?? 0;
  return this.tmp.set(x, y);
}

/**
 * Get the angle between three 2d points, A --> B --> C.
 * Assumes A|B and B|C have lengths > 0.
 * @param {Point} a   First point
 * @param {Point} b   Second point
 * @param {Point} c   Third point
 * @param {object} [options]  Options that affect the calculation
 * @param {boolean} [options.clockwiseAngle]  If true, return the clockwise angle.
 * @returns {number}  Angle, in radians
 */
function angleBetween(a, b, c, { clockwiseAngle = false } = {}) {
  // See https://mathsathome.com/angle-between-two-vectors/
  // Create new pixi points so that 2d distance works when passing 3d points.
  using ba = a.subtract(b);
  using bc = c.subtract(b);

  // Use atan2 instead of acos for numerical stability.
  const angle1 = Math.atan2(ba.y, ba.x);
  const angle2 = Math.atan2(bc.y, bc.x);
  let angle = Math.abs(angle1 - angle2);
  if ( angle > Math.PI ) angle = (2 * Math.PI) - angle;

  // const dot = ba.dot(bc);
  // const denom = ba.magnitude() * bc.magnitude();
  // let angle = Math.acos(dot / denom);
  if ( clockwiseAngle && foundry.utils.orient2dFast(a, b, c) > 0 ) angle = (Math.PI * 2) - angle;
  return angle;
}

/**
 * Distance between two 2d points
 * @param {object} a    Any object with x,y properties
 * @param {object} b    Any object with x,y properties
 * @returns {number}
 */
function distanceBetween(a, b) {
  const dx = (b.x - a.x) || 0; // In case x is undefined.
  const dy = (b.y - a.y) || 0;
  return Math.hypot(dx, dy);
}

/**
 * Distance squared between two 2d points
 * @param {object} a    Any object with x,y properties
 * @param {object} b    Any object with x,y properties
 * @returns {number}
 */
function distanceSquaredBetween(a, b) {
  const dx = (b.x - a.x) || 0; // In case x is undefined.
  const dy = (b.y - a.y) || 0;
  return (dx ** 2) + (dy ** 2);
}

/**
 * Hashing key for a 2d point, rounded to nearest integer.
 * Ordered, so sortable.
 * @returns {number}
 */
function key() {
  return this.constructor.key(this);
}

function staticKey(pt) {
  const x = Math.round(pt.x);
  const y = Math.round(pt.y);
  return (x << 16) ^ y;
}

/**
 * Invert a wall key to get the coordinates.
 * Key = (MAX_TEXTURE_SIZE * x) + y, where x and y are positive integers.
 * @param {number} key      Integer key
 * @returns {PIXI.Point} coordinates
 */
function invertKey(key, outPoint) {
  outPoint ??= this.tmp;
  outPoint.x = key >> 16;
  // const x = Math.floor(key * MAX_TEXTURE_SIZE_INV);
  outPoint.y = key - (MAX_TEXTURE_SIZE * outPoint.x);
  return outPoint;
}

/**
 * String key, rounding to a given number of decimals. Useful for sets when the integer key is too imprecise.
 * @param {number} [places=6]   Number of decimals
 */
function stringKey(places=6) {
  return `${this.x.toFixed(places)},${this.y.toFixed(places)}`;
}

/**
 * Invert a string key.
 * @param {string}
 * @param {PIXI.Point} out    The new point to copy to.
 * @returns {PIXI.Point}
 */
function invertStringKey(str, out) {
  out ??= this.tmp;
  const [xStr, yStr] = str.split(",");
  return out.set(Number(xStr) || 0, Number(yStr) || 0);
}


/**
 * Take an array of 2d points and flatten them to an array of numbers,
 * like what is used by PIXI.Polygon.
 * Much faster than Array.flatMap.
 * @param {Point[]} ptsArr        Array of objects with x, y values
 * @param {function} transformFn  Function to apply to each object
 * @returns {number[]} An array with [pt0.x, pt0.y, pt1.x, ...]
 */
function flatMapPoints(ptsArr, transformFn = pt => pt) {
  const N = ptsArr.length;
  const ln = N * 2;
  const newArr = Array(ln);
  for ( let i = 0; i < N; i += 1 ) {
    const j = i * 2;
    const pt = transformFn(ptsArr[i], i);
    newArr[j] = pt.x;
    newArr[j + 1] = pt.y;
  }
  return newArr;
}

/**
 * Same as Ray.fromAngle but returns a point instead of constructing the full Ray.
 * @param {Point}   origin    Starting point.
 * @param {Number}  radians   Angle to move from the starting point.
 * @param {Number}  distance  Distance to travel from the starting point.
 * @returns {Point}  Coordinates of point that lies distance away from origin along angle.
 */
function fromAngleStatic(origin, radians, distance) {
  const dx = Math.cos(radians);
  const dy = Math.sin(radians);
  return this.tmp.set(origin.x + (dx * distance), origin.y + (dy * distance));
}

/**
 * Same as Ray.fromAngle but returns a point instead of constructing the full Ray.
 * @param {Number}  radians   Angle to move from the starting point.
 * @param {Number}  distance  Distance to travel from the starting point.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {Point}  Coordinates of point that lies distance away from origin along angle.
 */
function fromAngle(radians, distance, outPoint) {
  outPoint ??= this.constructor.tmp;
  const dx = Math.cos(radians);
  const dy = Math.sin(radians);
  outPoint.copyFrom({ x: dx, y: dy});
  return this.add(outPoint.multiplyScalar(distance, outPoint), outPoint);
}

/**
 * Copies `x` and `y` and `z` from the given point into this point.
 * Only copies properties that exist on p.
 * So it is permissible to pass, e.g., pt.copyFrom({y: 2}).
 * @param {Point} p - The point to copy from
 * @returns {Point3d} The point instance itself
 */
function copyPartial(p) {
  if ( Object.hasOwn(p, "x") ) this.x = p.x;
  if ( Object.hasOwn(p, "y") ) this.y = p.y;
  return this;
}

/**
 * Point between two points on a line
 * @param {PIXI.Point} a
 * @param {PIXI.Point} b
 * @returns {PIXI.Point}
 */
function midPoint(a, b, outPoint) {
  outPoint ??= this.tmp;
  a.x ||= 0;
  a.y ||= 0;
  b.x ||= 0;
  b.y ||= 0;
  return outPoint.set( a.x + ((b.x - a.x) / 2), a.y + ((b.y - a.y) / 2));
}

/**
 * Add a point to this one.
 * Based on https://api.pixijs.io/@pixi/math-extras/src/pointExtras.ts.html
 * @param {PIXI.Point} other    The point to add to `this`.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function add(other, outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = this.x + other.x;
  outPoint.y = this.y + other.y;
  return outPoint;
}

/**
 * Subtract a point from this one.
 * Based on https://api.pixijs.io/@pixi/math-extras/src/pointExtras.ts.html
 * @param {PIXI.Point} other    The point to subtract from `this`.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function subtract(other, outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = this.x - other.x;
  outPoint.y = this.y - other.y;

  return outPoint;
}

/**
 * Multiply `this` point by another.
 * Based on https://api.pixijs.io/@pixi/math-extras/src/pointExtras.ts.html
 * @param {PIXI.Point} other    The point to subtract from `this`.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function multiply(other, outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = this.x * other.x;
  outPoint.y = this.y * other.y;
  return outPoint;
}

/**
 * Multiply `this` point by a scalar
 * Based on https://api.pixijs.io/@pixi/math-extras/src/pointExtras.ts.html
 * @param {PIXI.Point} other    The point to subtract from `this`.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function multiplyScalar(scalar, outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = this.x * scalar;
  outPoint.y = this.y * scalar;
  return outPoint;
}

/**
 * Divide `this` point by another.
 * Based on https://api.pixijs.io/@pixi/math-extras/src/pointExtras.ts.html
 * @param {PIXI.Point} other    The point to subtract from `this`.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function divide(other, outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = this.x / other.x;
  outPoint.y = this.y / other.y;
  return outPoint;
}

/**
 * Get the minimum of x and y values, respectively, between two points.
 * @param {PIXI.Point} other    The point to compare to `this`.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function min(other, outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = Math.min(this.x, other.x);
  outPoint.y = Math.min(this.y, other.y);
  return outPoint;
}

/**
 * Get the maximum of x and y values, respectively, between two points.
 * @param {PIXI.Point} other    The point to compare to `this`.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function max(other, outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = Math.max(this.x, other.x);
  outPoint.y = Math.max(this.y, other.y);
  return outPoint;
}

/**
 * Get the absolute of the coordinates.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function abs(outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = Math.abs(this.x);
  outPoint.y = Math.abs(this.y);
  return outPoint;
}

/**
 * Get the sign of the coordinates.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function sign(outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = Math.sign(this.x);
  outPoint.y = Math.sign(this.y);
  return outPoint;
}

/**
 * Get the floor of the coordinates.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function floor(outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = Math.floor(this.x);
  outPoint.y = Math.floor(this.y);
  return outPoint;
}

/**
 * Get the ceiling of the coordinates.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function ceil(outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = Math.ceil(this.x);
  outPoint.y = Math.ceil(this.y);
  return outPoint;
}

/**
 * Take the square root of each coordinate.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function sqrt(outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.x = Math.sqrt(this.x);
  outPoint.y = Math.sqrt(this.y);
  return outPoint;
}

/**
 * Make all coordinates finite.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function makeFinite(outPoint) {
  outPoint ??= this.constructor.tmp;
  const { x, y } = this;
  outPoint.x = isFinite(x) ? x : Number.MAX_SAFE_INTEGER * Math.sign(x);
  outPoint.y = isFinite(y) ? y : Number.MAX_SAFE_INTEGER * Math.sign(y);
  return outPoint;
}



/**
 * Dot product of this point with another.
 * (Sum of the products of the components)
 * @param {PIXI.Point} other
 * @returns {number}
 */
function dot(other) {
  return (this.x * other.x) + (this.y * other.y);
}

/**
 * Dot product of this point with itself.
 * @returns {number}
 */
function dot2() { return (this.x ** 2) + (this.y ** 2); }

/**
 * Magnitude (length, or sometimes distance) of this point.
 * Square root of the sum of squares of each component.
 * @returns {number}
 */
function magnitude() {
  // Same as Math.sqrt(this.x * this.x + this.y * this.y)
  return Math.hypot(this.x, this.y);
}

/**
 * Magnitude squared.
 * Avoids square root calculations.
 * @returns {number}
 */
function magnitudeSquared() {
  return (this.x ** 2) + (this.y ** 2);
}

/**
 * Test if `this` is nearly equal to another point.
 * @param {PIXI.Point} other
 * @param {number} epsilon
 * @returns {boolean}
 */
function almostEqual(other, epsilon = 1e-08) {
  return this.x.almostEqual(other.x, epsilon) && this.y.almostEqual(other.y, epsilon);
}

/**
 * Normalize the point.
 * @param {PIXI.Point} [outPoint]    A point-like object in which to store the value.
 *   (Will create new point if none provided.)
 * @returns {PIXI.Point}
 */
function normalize(outPoint) {
  return this.multiplyScalar(1 / this.magnitude(), outPoint);
}

/**
 * Project along a line from this point toward another point by some
 * proportion of the distance between this and the other point.
 * @param {Point3d|PIXI.Point} other
 * @param {number} t  Ratio to move toward the other point.
 * @returns {Point3d|PIXI.Point}
 */
function projectToward(other, t, outPoint) {
  outPoint ??= this.constructor.tmp;
  const delta = other.subtract(this, outPoint);
  this.add(delta.multiplyScalar(t, outPoint), outPoint);
  return outPoint;
}

/**
 * Project a certain distance toward a known point.
 * @param {PIXI.Point} other    The point toward which to project
 * @param {number} distance     The distance to move from this toward other.
 * @returns {Point3d|PIXI.Point}
 */
function towardsPoint(other, distance, outPoint) {
  outPoint ??= this.constructor.tmp;
  if ( !distance ) return outPoint.copyFrom(this);
  using delta = other.subtract(this);
  const t = distance / delta.magnitude();
  return this.add(delta.multiplyScalar(t, delta), outPoint); // Note: this might equal other or outPoint.
}

/**
 * Project a certain squared-distance toward a known point.
 * @param {PIXI.Point} other    The point toward which to project
 * @param {number} distance2     The distance-squared to move from this toward other; can be negative
 * @returns {Point3d|PIXI.Point}
 */
function towardsPointSquared(other, distance2, outPoint) {
  outPoint ??= this.constructor.tmp;
  if ( !distance2 ) return outPoint.copyFrom(this);
  using delta = other.subtract(this);
  const sign = Math.sign(distance2);
  const t = sign * Math.sqrt(Math.abs(distance2) / delta.magnitudeSquared());
  return this.add(delta.multiplyScalar(t, delta), outPoint); // Note: this might equal other or outPoint.
}

/**
 * Find the point along a line from this point to another point
 * that equals the given coordinate value for the given coordinate.
 * @param {Point3d|PIXI.Point} other      Other point on the line
 * @param {number} value                  Value
 * @param {string} coordinate             "x", "y", or "z"
 * @param {Point3d|PIXI.Point} [outPoint] A point-like object to store the result.
 * @returns {t|null}    Null if the line is parallel to that coordinate axis.
 *   Pass an outPoint if the actual point is desired.
 */
function projectToAxisValue(other, value, coordinate, outPoint) {
  outPoint ??= this.constructor.tmp;
  coordinate ??= "x";
  other.subtract(this, outPoint);
  if ( outPoint[coordinate] === 0 ) return null; // Line is parallel to that coordinate axis.

  const t = (value - this[coordinate]) / outPoint[coordinate];
  this.add(outPoint.multiplyScalar(t, outPoint), outPoint);
  return t;
}

/**
 * Rotate a 2d point around a given angle from the origin.
 * @param {PIXI.Point} pt   Point to rotate
 * @param {number} angle  In radians
 * @param {PIXI.Point} [outPoint] A point-like object to store the result.
 * @returns {PIXI.Point} The outPoint
 */
function rotate(pt, angle, outPoint) {
  outPoint ??= pt.constructor.tmp;
  const cAngle = Math.cos(angle);
  const sAngle = Math.sin(angle);
  const { x, y } = pt; // Avoid accidentally using the outPoint values when calculating new y.
  outPoint.x = (x * cAngle) - (y * sAngle);
  outPoint.y = (y * cAngle) + (x * sAngle);
  return outPoint;
}


/**
 * The effective maximum texture size that Foundry VTT "ever" has to worry about.
 * @type {number}
 */
const MAX_TEXTURE_SIZE = Math.pow(2, 16);
const MAX_TEXTURE_SIZE_INV = 1 / MAX_TEXTURE_SIZE;

// For parallel with Point3d.
function to2d(_opts, outPoint) {
  outPoint ??= this.constructor.tmp;
  outPoint.copyFrom(this);
  return outPoint;
}

/**
 * Iterator: x then y.
 */
PIXI.Point.prototype[Symbol.iterator] = function() {
  const keys = ["x", "y"];
  let index = 0;
  const data = this;
  return {
    next() {
      if ( index < 2 ) return {
        value: data[keys[index++]],
        done: false };
      else return { done: true };
    }
  };
}

/**
 * Check if this instance matches a given type name,
 * supporting inheritance from parent classes.
 * @param {string} typeName
 * @returns {boolean}
 */
function is(typeName) { return this.constructor.TYPE_HIERARCHY.includes(typeName); }

/** @type {string} */
PIXI.Point.TYPE = "Point2d";

/** @type {string[]} */
PIXI.Point.TYPE_HIERARCHY = [PIXI.Point.TYPE];

PATCHES.PIXI.GETTERS = {
  key,
};

PATCHES.PIXI.STATIC_GETTERS = {
  pool: function() { return Pool.getPool(this); },
  tmp: function() { return this.pool.acquire(); },
}

PATCHES.PIXI.STATIC_METHODS = {
  midPoint,
  fromAngle: fromAngleStatic,
  distanceBetween,
  distanceSquaredBetween,
  angleBetween,
  flatMapPoints,
  fromObject,
  invertKey,
  key: staticKey,
  rotate,
  invertStringKey,

  // Pool
  onRelease,
  release: Poolable.release,
  _release: Poolable._release,
  buildNObjects: Poolable.buildNObjects,
  createN: function(n) { return this.pool.acquireMultiple(n); }
};


Symbol.dispose ??= Symbol("Symbol.dispose");
PATCHES.PIXI.METHODS = {
  clone,
  add,
  subtract,
  multiply,
  multiplyScalar,
  divide,
  min,
  max,
  copyPartial,
  abs,
  sign,
  floor,
  ceil,
  sqrt,
  makeFinite,
  dot,
  dot2,
  magnitude,
  magnitudeSquared,
  almostEqual,
  normalize,
  projectToward,
  towardsPoint,
  towardsPointSquared,
  projectToAxisValue,
  roundDecimals,
  roundNearWhole,
  fromAngle,
  to2d,
  toString: function() { return `{x: ${this.x}, y: ${this.y}}`},
  stringKey,

  // Pool
  release: function() { this.constructor.release(this); },

  is,

  // Patching cannot handle this approach because Symbol.dispose is special and will not be listed as an Object.entries().
  // [Symbol.dispose]: function() { this.constructor._release(this); },
};

// Alternative to patching.
PIXI.Point.prototype[Symbol.dispose] = function() {
  if ( !this.constructor._release ) return;
  this.constructor._release(this);
}


