/* globals
*/
"use strict";

import { CenteredPolygonBase } from "./CenteredPolygonBase.js";

/* Testing
CenteredPolygon = CONFIG.GeometryLib.lib.CenteredPolygon.CenteredPolygon
Draw = CONFIG.GeometryLib.lib.Draw;

drawing = canvas.drawings.placeables[0]
poly = CenteredPolygon.fromDrawing(drawing)
Draw.shape(poly, { color: Draw.COLORS.red })

poly2 = new CenteredPolygon(...poly.points)

pts = [...poly.iteratePoints()]
pts.forEach(pt => api.drawing.drawPoint(pt))

bounds = poly.getBounds()
drawing.drawShape(bounds)
*/

/**
 * Follows the approach of polygon Drawing and RegularPolygon class.
 * Holds a set of points that can be rotated.
 *
 * new CenteredPolygon(...points) takes Cartesian points, like PIXI.Polygon.
 */
export class CenteredPolygon extends CenteredPolygonBase {

  /** @type {string} */
  static TYPE = "CenteredPolygon";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  /**
   * Construct a polygon from an origin and points relative to that origin.
   * The origin is used as given (it is the center of rotation), even if it is not the centroid.
   * @param {Point} origin              Center point of the polygon
   * @param {number[]|Point[]} points   Unrotated points, where 0,0 is the origin
   * @param {object} [options]
   * @param {number} [options.rotation=0]   Rotation, in degrees, from a starting point due east
   * @returns {CenteredPolygon}
   */
  static fromCenteredPoints(origin, points, { rotation = 0 } = {}) {
    const out = new this();
    out.origin = origin;
    out.rotation = rotation;
    out._setFixedPoints(points);
    return out;
  }

  /**
   * Construct a centered polygon from a PIXI polygon.
   * Assumes the polygon points have not yet been rotated.
   * @param {PIXI.Polygon} poly
   * @param {object} [options]
   * @param {number} [options.rotation=0]   Rotation, in degrees, about the centroid
   * @returns {CenteredPolygon}
   */
  static fromPIXIPolygon(poly, { rotation = 0 } = {}) {
    const out = new this(poly.points);
    out.rotation = rotation;
    return out;
  }

  /**
   * Construct a centered polygon using the values in drawing shape.
   * @param {Drawing} drawing
   * @returns {CenteredPolygon}
   */
  static fromDrawing(drawing) {
    const { x, y, shape, rotation } = drawing.document;
    const { points, width, height } = shape;
    const halfWidth = width * 0.5;
    const halfHeight = height * 0.5;

    // Recenter around 0, 0
    const ln = points.length;
    const pts = Array(ln);
    for ( let i = 0; i < ln; i += 2 ) {
      pts[i] = points[i] - halfWidth;
      pts[i + 1] = points[i + 1] - halfHeight;
    }

    const origin = { x: x + halfWidth, y: y + halfHeight };
    const out = this.fromCenteredPoints(origin, pts, { rotation });
    out._drawing = drawing; // For debugging
    return out;
  }
}