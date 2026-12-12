/* globals
*/
"use strict";

import { AnchoredPolygon } from "./AnchoredPolygon.js";

/**
 * A MatrixPolygon that always has exactly 4 points, in perimeter order.
 * All the behavior of MatrixPolygon applies: anchor, rotation, scaling, and translation.
 *
 * new MatrixQuad(...points) takes the same forms as PIXI.Polygon. A fifth point that repeats the first
 * is dropped. An empty quad, with no points, is permitted so that it can be filled in later.
 */
export class AnchoredQuad extends AnchoredPolygon {

  /** @type {string} */
  static TYPE = "AnchoredQuad";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY];

  /**
   * @param {number[]} flat
   * @returns {number[]}
   * @throws {Error} If there are not 4 points
   */
  _normalizePoints(flat) {
    let pts = super._normalizePoints(flat);

    // Drop a closing point that repeats the first.
    if ( pts.length === 10
      && Math.abs(pts[0] - pts[8]) < 1e-8
      && Math.abs(pts[1] - pts[9]) < 1e-8 ) pts = pts.slice(0, 8);

    if ( pts.length && pts.length !== 8 ) {
      throw new Error(`${this.constructor.name}|Requires 4 points; received ${pts.length * 0.5}.`);
    }
    return pts;
  }
}