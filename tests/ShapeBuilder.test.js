/* globals
canvas,
PIXI,
*/
"use strict";

import { ShapeBuilder } from "../ShapeBuilder.js";
import { MODULE_ID } from "../../const.js";

// ----- NOTE: Tolerances ----- //

const AREA_RATIO_TOLERANCE = 0.01; // 1%, to allow for different curve densities.
const BOUNDS_TOLERANCE = 2; // Pixels.

/**
 * Call the builder method directly: fromRegionShape catches errors and returns Foundry's
 * polygons, which would let a broken method pass.
 */
const BUILDERS = {
  circle: "fromCircleShape",
  cone: "fromConeShape",
  ellipse: "fromEllipseShape",
  emanation: "fromEmanationShape",
  grid: "fromGridShape",
  line: "fromLineShape",
  polygon: "fromPolygonShape",
  rectangle: "fromRectangleShape",
  ring: "fromRingShape",
};

// ----- NOTE: Helpers ----- //

function builtPolygons(shape) {
  const method = BUILDERS[shape.type];
  if ( !method ) throw Error(`No ShapeBuilder method for shape type "${shape.type}"`);
  return ShapeBuilder[method](shape)
    .map(s => s instanceof PIXI.Polygon ? s : s.toPolygon())
    .filter(p => p.points.length >= 6);
}

/** Net area: holes are subtracted from solids. */
function netArea(polys) {
  return Math.abs(polys.reduce((sum, p) => sum + ((p.isPositive ? 1 : -1) * Math.abs(p.signedArea())), 0));
}

/** Bounds of all the polygons together. Math.min and Math.max keep any NaN, so bad points fail. */
function totalBounds(polys) {
  const xs = polys.flatMap(p => p.points.filter((_v, i) => !(i % 2)));
  const ys = polys.flatMap(p => p.points.filter((_v, i) => i % 2));
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
}

/** @returns {string[]} Description of each difference; empty if nearly equal. */
function compareShape(shape) {
  const ours = builtPolygons(shape);
  const theirs = shape.polygons.filter(p => p.points.length >= 6);
  if ( !ours.length || !theirs.length ) {
    return ours.length === theirs.length ? [] : [`polygon count ${ours.length}, expected ${theirs.length}`];
  }

  const problems = [];
  const ratio = netArea(ours) / netArea(theirs);
  if ( !(Math.abs(ratio - 1) <= AREA_RATIO_TOLERANCE) ) problems.push(`area ratio ${ratio.toFixed(4)}`);

  const a = totalBounds(ours);
  const b = totalBounds(theirs);
  for ( const key of Object.keys(b) ) {
    if ( !(Math.abs(a[key] - b[key]) <= BOUNDS_TOLERANCE) ) {
      problems.push(`bounds ${key} ${a[key].toFixed(1)}, expected ${b[key].toFixed(1)}`);
    }
  }
  return problems;
}

/** Group the current scene's region shapes by type, grid setting, and rotation. */
function groupSceneShapes() {
  const groups = new Map();
  for ( const region of canvas.scene.regions ) {
    region.shapes.forEach((shape, idx) => {
      const key = `${shape.type}, ${shape.gridBased ? "gridded" : "gridless"}, rotation ${shape.rotation ?? 0}`;
      if ( !groups.has(key) ) groups.set(key, []);
      groups.get(key).push({ shape, label: `${region.name} (${region.id}) shape ${idx}` });
    });
  }
  return new Map([...groups].sort(([a], [b]) => a.localeCompare(b)));
}

// ----- NOTE: Tests ----- //

export function registerTests(quench) {
  quench.registerBatch(`${MODULE_ID}.libGeometry.ShapeBuilder`, context => {
    const { describe, it, expect } = context;

    describe("region shape polygons match Foundry", () => {
      const groups = groupSceneShapes(); // Read when the batch runs, so it uses the current scene.
      if ( !groups.size ) it.skip("the current scene has no region shapes");

      for ( const [key, entries] of groups ) {
        it(key, () => {
          const failures = [];
          for ( const { shape, label } of entries ) {
            try {
              const problems = compareShape(shape);
              if ( problems.length ) failures.push(`${label}: ${problems.join("; ")}`);
            } catch(err) {
              failures.push(`${label}: ${err.message}`);
            }
          }
          expect(failures, failures.join("\n")).to.be.empty;
        });
      }
    });
  },  { displayName: "libGeometry: ShapeBuilder" });
}