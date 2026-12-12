/* globals
canvas,
PIXI,
*/
"use strict";

import { Segment } from "./Segment.js";

/**
 * Static utility methods to create and modify PIXI.Polygon shapes relative to an anchor point.
 * No matrices and no stored state: each method does the arithmetic directly on the points.
 *
 * Conventions:
 * - Angles are in radians, positive turning from +x toward +y (clockwise on screen, as in Foundry).
 * - An `anchor` is any object with x and y.
 * - Every method returns a new PIXI.Polygon unless `out` is given. `out` may be the input polygon, to modify
 *   it in place. `out` is always the last argument, as in the GeometryLib PIXI.Polygon patches.
 * - Created polygons list their corners as top-left, top-right, bottom-right, bottom-left when unrotated,
 *   the same order as PIXI.Rectangle#toPolygon, so they have the same orientation.
 */
export class ShapeBuilder {

  // ----- NOTE: Creation ----- //

  /**
   * Create a rectangle that extends from an anchor in a direction. The anchor is the midpoint of the start side.
   * @param {object} anchor           Midpoint of the starting side
   * @param {number} direction        Direction of the ray, in radians. 0 points along +x.
   * @param {number} length           Distance along the direction
   * @param {number} width            Distance across, centered on the ray
   * @param {PIXI.Polygon} [out]      Polygon to write to
   * @returns {PIXI.Polygon}
   */
  static rectangularRayFromPoint(anchor, direction, length, width, out) {
    const c = this.#snap(Math.cos(direction));
    const s = this.#snap(Math.sin(direction));
    const half = width * 0.5;

    // Unit perpendicular, to the "left" of the direction when direction = 0 (that is, toward -y).
    const px = s * half;
    const py = -c * half;
    const lx = c * length;
    const ly = s * length;
    const { x, y } = anchor;
    return this.#build(out, [
      x + px, y + py, // Start, top
      x + px + lx, y + py + ly, // End, top
      x - px + lx, y - py + ly, // End, bottom
      x - px, y - py, // Start, bottom
    ]);
  }

  /**
   * Create an unrotated rectangle with the anchor at its top left corner.
   * @param {object} anchor           Top left corner
   * @param {number} length           Extent along x
   * @param {number} width            Extent along y
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  static rectangleFromTopLeft(anchor, length, width, out) {
    const { x, y } = anchor;
    return this.#build(out, [
      x, y,
      x + length, y,
      x + length, y + width,
      x, y + width,
    ]);
  }

  /**
   * Build a 2d cone shape per FoundryVTT rules.
   * @param {Point2d} apex            Origin of the cone
   * @param {number} radius           Distance from apex along center of cone to the curve, in pixel units
   * @param {number} theta            Angle of the cone, in radians
   * @param {number} rotation         Rotation of the cone, in radians
   * @returns {PIXI.Polygon}
   */
  static construct2dConeShape(apex, radius, theta, rotation, curvature = "flat", density = 0) {
    let arcCircle;
    let arcStartAngle;
    let arcEndAngle;
    switch ( curvature ) {
      case "flat": {
        const base = this.flatConeBase(apex, radius, theta, rotation)
        const poly = new PIXI.Polygon(apex, base.a, base.b);
        base.release();
        return poly;
      }

      case "round":
        arcCircle = this.roundConeCircle(apex, radius, theta, rotation);
        arcStartAngle = Math.normalizeRadians(-Math.PI_1_2 + rotation);
        arcEndAngle = Math.normalizeRadians(Math.PI_1_2 + rotation);
        break;

      case "semicircle":
        arcCircle = this.semiCircleConeCircle(apex, radius, theta, rotation);
        arcStartAngle = Math.normalizeRadians(-Math.PI_1_2 + rotation);
        arcEndAngle = Math.normalizeRadians(Math.PI_1_2 + rotation);
        break;

      default: throw new Error("Cone type not recognized.");
    }

    // Construct the arc polygon.
    density ||= PIXI.Circle.approximateVertexDensity(canvas.grid.size * 2);
    const arcPoints = arcCircle.pointsForArc(arcStartAngle, arcEndAngle, { density, includeEndpoints: true });
    const coneShape = new PIXI.Polygon(apex, ...arcPoints);
    return coneShape;
  }


  // ----- NOTE: Modification ----- //

  /**
   * Rotate a polygon about an anchor.
   * @param {PIXI.Polygon} polygon
   * @param {number} angle            Radians
   * @param {object} [anchor]         Pivot. Defaults to the polygon centroid.
   * @param {PIXI.Polygon} [out]      Defaults to a new polygon; may be the polygon itself
   * @returns {PIXI.Polygon}
   */
  static rotateFromPoint(polygon, angle, anchor, out) {
    anchor ??= this.#centroid(polygon);
    const c = this.#snap(Math.cos(angle));
    const s = this.#snap(Math.sin(angle));
    const { x: ax, y: ay } = anchor;
    return this.#map(polygon, out, (x, y) => {
      const dx = x - ax;
      const dy = y - ay;
      return [ax + (dx * c) - (dy * s), ay + (dx * s) + (dy * c)];
    });
  }

  /**
   * Translate a polygon by the vector from the anchor to a destination.
   * That is, a polygon point located at the anchor ends up at the destination.
   * @param {PIXI.Polygon} polygon
   * @param {object} destination      Ending location of the move
   * @param {object} [anchor]         Starting location of the move. Defaults to the polygon centroid.
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  static translateFromPoint(polygon, destination, anchor, out) {
    anchor ??= this.#centroid(polygon);
    const dx = destination.x - anchor.x;
    const dy = destination.y - anchor.y;
    return this.#map(polygon, out, (x, y) => [x + dx, y + dy]);
  }

  /**
   * Scale a polygon relative to an anchor; the anchor stays where it is.
   * @param {PIXI.Polygon} polygon
   * @param {number} scaleX
   * @param {number} [scaleY=scaleX]
   * @param {object} [anchor]         Fixed point. Defaults to the polygon centroid.
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  static scaleFromPoint(polygon, scaleX, scaleY = scaleX, anchor, out) {
    anchor ??= this.#centroid(polygon);
    const { x: ax, y: ay } = anchor;
    return this.#map(polygon, out, (x, y) => [ax + ((x - ax) * scaleX), ay + ((y - ay) * scaleY)]);
  }

  // ----- NOTE: Cone helpers ----- //

  /**
   * Base points for a flat cone.
   * @param {PIXI.Point} apex         Origin (top point) of the cone
   * @param {number} radius           Radius of the cone arc
   * @param {number} theta            Cone angle, in radians
   * @param {number} [rotation=0]     Cone rotation, in radians
   * @returns {Segment}
   */
  static flatConeBase(apex, radius, theta, rotation = 0) {
    // Find the length of a leg.
    const halfAngle = theta / 2;
    const sideLength = radius / Math.cos(halfAngle); // Hypotenuse

    // Project the base points using the side length and angles.
    const b = apex.fromAngle(rotation - halfAngle, sideLength);
    const c = apex.fromAngle(rotation + halfAngle, sideLength);
    return new Segment(b, c);
  }

  /**
   * Base points for a semicircle cone.
   * @param {PIXI.Point} apex         Origin (top point) of the cone
   * @param {number} radius           Radius of the cone arc
   * @param {number} theta            Cone angle, in radians
   * @param {number} [rotation=0]     Cone rotation, in radians
   * @returns {Segment}
   */
  static semiCircleConeBase(apex, totalLength, theta, rotation = 0) {
    // Find the length of a leg.
    // l = h / cos(theta / 2)
    const halfAngle = theta / 2;
    const h = totalLength / (1 + Math.tan(halfAngle));
    const sideLength = h / ( Math.cos(halfAngle));

    // Project the base points using the side length and angles.
    const a = apex.fromAngle(rotation - halfAngle, sideLength);
    const b = apex.fromAngle(rotation + halfAngle, sideLength);
    return new Segment(a, b);
  }

  /**
   * Base points for a round cone.
   * @param {PIXI.Point} apex         Origin (top point) of the cone
   * @param {number} radius           Radius of the cone arc
   * @param {number} theta            Cone angle, in radians
   * @param {number} [rotation=0]     Cone rotation, in radians
   * @returns {Segment}
   */
  static roundConeBase(apex, radius, theta, rotation) {
    const halfAngle = theta / 2;

    // Project a and b by the radius along the half angle.
    const a = apex.fromAngle(rotation - halfAngle, radius);
    const b = apex.fromAngle(rotation + halfAngle, radius);
    return new Segment(a, b);
  }


  /**
   * Get the circle shape the forms the round cone arc.
   * @param {PIXI.Point} apex         Origin (top point) of the cone
   * @param {number} radius           Radius of the cone arc
   * @returns {PIXI.Circle}
   */
  static roundConeCircle(apex, radius) { return new PIXI.Circle(apex.x, apex.y, radius); }

/* Round cone

                   ...---...
               .•'     |d    '•.  <-- Arc
              |------- C -------| <-- Base line
               \       |       /
                \      | h    /
                a\     |     /b
                  \    |    /
                   \   |   /  Total length t = h + d = a = b
                    \  |  /   Side length = l
                     \ | /    Cone Angle = φ
                       P (Apex)


*/


  /**
   * Get the circle shape the forms the semicircle cone arc.
   * @param {PIXI.Point} apex         Origin (top point) of the cone
   * @param {number} totalLength      Length from apex to the arc along the middle line of the cone
   * @param {number} theta            Cone angle, in radians
   * @param {number} [rotation=0]     Cone rotation, in radians
   * @returns {PIXI.Circle}
   */
  static semiCircleConeCircle(apex, totalLength, theta, rotation = 0 ) {
/*
                     .---.
                 . '       ' .
               /               \  <-- Half-circle arc
              |------- C -------| <-- Base line (Diameter = 2 * l * sin(φ/2))
               \       |       /
                \      | h    /
                 \     |     /
                  \    |    /
                   \   |   /  Total length t = h + r
                    \  |  /   Side length = l
                     \ | /    Cone Angle = φ
                       P (Apex)
*/
    // Base of cone is flat line segment that forms the diameter of the circle.
    // arc radius = h / 2 = l * sin(theta / 2)
    // Two straight sides of cone form isoceles triangle.
    // base length (h) = 2 * l * sin(theta / 2)
    // totalLength = h + radius
    // h = totalLength / (1 + tan(theta / 2))
    // cx = apex.x + h * cos(rotation)
    // cy = apex.y + h * sin(rotation)

    // tan = opp / adj
    // Math.tan(theta/2) = r / h
    // r = h * Math.tan(theta/2)
    // t = h + r
    // t = h + h *  Math.tan(theta/2) = h * (1 + Math.tan(theta/2))
    // h = t / (1 + Math.tan(theta/2))

    // Altitude of the triangle (distance from P to C).
    const halfAngle = theta / 2;
    const h = totalLength / (1 + Math.tan(halfAngle));

    // Radius of the half-circle arc
    const arcRadius = h * Math.tan(halfAngle);

    // Construct circle that creates the arc.
    const x = apex.x + (h * Math.cos(rotation));
    const y = apex.y + (h * Math.sin(rotation));
    return new PIXI.Circle(x, y, arcRadius)
  }

  // ----- NOTE: Helpers ----- //

  /** Avoid cos(π/2) = 6e-17, so right angles give exact coordinates. */
  static #snap(v) { return Math.abs(v) < 1e-12 ? 0 : v; }

  static #centroid(polygon) {
    const c = polygon.center;
    const out = { x: c.x, y: c.y };
    c.release?.(); // Centroid is a pooled temporary point.
    return out;
  }

  /** Clear cached values that depend on the points. A negative scale can flip the orientation. */
  static #refresh(poly) {
    poly._isPositive = undefined;
    if ( poly.bounds ) poly.bounds = poly.getBounds();
  }

  /** Write a flat array of points to out (or a new polygon). */
  static #build(out, pts) {
    if ( !out ) return new PIXI.Polygon(pts);
    out.points = pts;
    this.#refresh(out);
    return out;
  }

  /** Apply fn(x, y) => [x, y] to every point; handle out === polygon. */
  static #map(polygon, out, fn) {
    const src = polygon.points;
    const n = src.length;
    const pts = new Array(n);
    for ( let i = 0; i < n; i += 2 ) [pts[i], pts[i + 1]] = fn(src[i], src[i + 1]);
    out ??= new PIXI.Polygon();
    if ( out === polygon ) {
      // Keep the same array so other references see the change.
      for ( let i = 0; i < n; i += 1 ) src[i] = pts[i];
    } else out.points = pts;
    if ( out !== polygon && "closeStroke" in polygon ) out.closeStroke = polygon.closeStroke;
    this.#refresh(out);
    return out;
  }
}