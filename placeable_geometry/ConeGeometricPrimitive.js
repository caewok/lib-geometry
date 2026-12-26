/* globals
CONFIG,
PIXI,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

// Geometry
import { ExtrudedPolygonPrimitive } from "./ModelGeometricPrimitive.js";

// LibGeometry
import { GEOMETRY_LIB_ID } from "../const.js";
import { ShapeBuilder } from "../ShapeBuilder.js";

const origin2d = new PIXI.Point(0, 0);
Object.freeze(origin2d);

/**
 * A ConePrimitive can represent a 3d extruded cone that is either flat, round, or semicircular.
 * Made up of a triangle base and arc shape, if any.
 */
export class ConePrimitive extends ExtrudedPolygonPrimitive {

  /** @type {string} */
  static TYPE = "ConePrimitive";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE, ...super.TYPE_HIERARCHY ];

  /** @type {"flat"|"round"|"semicircle"} */
  curvature = "flat";

  /** @type {number<degrees>} */
  angle = 0; // Angle of the cone at the apex.

  // ----- NOTE: Static factory methods ----- //

  /**
   * Cone built from a single triangle or a triangle + arc or half-circle.
   */
  static create(id, angle, { curvature = "rounded", density } = {}) {
    const rotation = 0;
    const theta = Math.toRadians(angle);
    const radius = 1;
    const conePoly = ShapeBuilder.construct2dConeShape(origin2d, radius, theta, rotation, curvature, density);
    const out = this.fromPrototypePolygon(id, conePoly, { density });
    out.curvature = curvature;
    out.angle = angle;
    return out;
  }


}