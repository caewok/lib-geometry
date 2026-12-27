/* globals
PIXI,
*/
"use strict";

import { Point3d } from "../3d/Point3d.js";
import { Polygon3d } from "../3d/Polygon3d.js";
import { CubePrimitive, CircularCylinderPrimitive, SpherePrimitive } from "../placeable_geometry/InstancedGeometricPrimitive.js";
import {
  ExtrudedPolygonPrimitive,
  ExtrudedPolygonPrimitiveWithHoles,
  PlanarPolygonPrimitive,
} from "../placeable_geometry/ModelGeometricPrimitive.js";
import { RingPrimitive } from "../placeable_geometry/RingGeometricPrimitive.js";
import { MODULE_ID } from "../../const.js";

// ----- NOTE: Fixtures ----- //

const pt = (x, y) => new PIXI.Point(x, y);

function square(half) {
  const poly = new PIXI.Polygon(-half, -half, half, -half, half, half, -half, half);
  if ( !poly.isPositive ) poly.reverseOrientation();
  return poly;
}

/** Instanced shape 100 x 100 wide, spanning z = 0 to 50. */
function sized(cl) {
  const shape = new cl(`test_${cl.TYPE}`);
  shape.setScale(new Point3d(100, 100, 50));
  shape.setPosition(new Point3d(0, 0, 25));
  return shape;
}

const extruded = () => ExtrudedPolygonPrimitive.fromPolygon("test_extruded", square(50), { topZ: 50, bottomZ: 0 });

/** Outer diameter 200, hole diameter 100, spanning z = 0 to 50. */
function ring() {
  const shape = RingPrimitive.create("test_ring");
  shape.solid.setScale(new Point3d(200, 200, 50));
  shape.holes[0].setScale(new Point3d(100, 100, 50));
  shape.setPosition(new Point3d(0, 0, 25));
  return shape;
}

/** Square frame: outer 200, hole 100, spanning z = -50 to 50. */
function frame() {
  const hole = square(50);
  hole.reverseOrientation();
  return ExtrudedPolygonPrimitiveWithHoles.fromPolygon("test_frame", square(100), [hole], { topZ: 50, bottomZ: -50 });
}

export function registerTests(quench) {
  quench.registerBatch(`${MODULE_ID}.libGeometry.GeometricPrimitive`, context => {
    const { describe, it, expect, afterEach } = context;
    const made = [];
    const track = shape => { made.push(shape); return shape; };
    afterEach(() => { made.forEach(shape => shape.destroy()); made.length = 0; });

    const SOLIDS = {
      cube: () => sized(CubePrimitive),
      cylinder: () => sized(CircularCylinderPrimitive),
      "extruded polygon": extruded,
    };

    describe("elevation lookup", () => {
      for ( const [name, make] of Object.entries(SOLIDS) ) {
        it(`${name}: returns the top inside and null outside`, () => {
          const shape = track(make());
          expect(shape.elevationAtCanvasLocation(pt(1, 2))).to.be.closeTo(50, 0.01);
          expect(shape.elevationAtCanvasLocation(pt(500, 500))).to.be.null;
        });
      }

      it("ring: returns the top on the band and null in the hole", () => {
        const shape = track(ring());
        expect(shape.elevationAtCanvasLocation(pt(75, 1))).to.be.closeTo(50, 0.01);
        expect(shape.elevationAtCanvasLocation(pt(1, 2))).to.be.null;
      });
    });

    describe("internal points", () => {
      const BUCKETS = { top: 50, middle: 25, bottom: 0 };
      const all = ip => Object.keys(BUCKETS).flatMap(key => [...ip[key].corners, ...ip[key].mids]);

      for ( const [name, make] of Object.entries(SOLIDS) ) {
        it(`${name}: each bucket is at its elevation`, () => {
          const ip = track(make()).internalPoints;
          for ( const [key, z] of Object.entries(BUCKETS) ) {
            const pts = [...ip[key].corners, ...ip[key].mids];
            expect(pts.length).to.be.greaterThan(0);
            for ( const p of pts ) expect(p.z).to.be.closeTo(z, 0.01);
          }
        });
      }

      it("follow the shape when it moves", () => {
        const shape = track(sized(CubePrimitive));
        expect(shape.internalPoints.center.x).to.be.closeTo(0, 0.01);
        shape.setPosition(new Point3d(300, 0, 25));
        expect(shape.internalPoints.center.x).to.be.closeTo(300, 0.01);
      });

      it("ring: none are in the hole", () => {
        const pts = all(track(ring()).internalPoints);
        expect(pts.length).to.be.greaterThan(0);
        for ( const p of pts ) expect(Math.hypot(p.x, p.y)).to.be.greaterThan(49.99);
      });
    });

    describe("slice winding", () => {
      // Offset from y = 0 to avoid slicing exactly through a vertex.
      const start = pt(-200, 1);
      const end = pt(200, 1);
      const all = { ...SOLIDS, sphere: () => sized(SpherePrimitive) };

      for ( const [name, make] of Object.entries(all) ) {
        it(`${name}: solid is not isPositive; reversed is`, () => {
          const shape = track(make());
          const solid = shape.verticalSlice(start, end);
          expect(solid).to.have.lengthOf(1);
          expect(solid[0].isPositive).to.be.false;

          shape.reverseOrientation();
          const hole = shape.verticalSlice(start, end);
          expect(hole).to.have.lengthOf(1);
          expect(hole[0].isPositive).to.be.true;
        });
      }

      it("flat frame: two solid pieces", () => {
        const cuts = track(frame()).verticalSlice(start, end);
        expect(cuts).to.have.lengthOf(2);
        for ( const cut of cuts ) expect(cut.isPositive).to.be.false;
      });

      it("frame tipped on its side: one outline with one hole", () => {
        const shape = track(frame());
        shape.setRotation(new Point3d(Math.PI / 2, 0, 0));
        const cuts = shape.verticalSlice(start, end);
        expect(cuts).to.have.lengthOf(2);
        const [outer, inner] = cuts.sort((a, b) => Math.abs(b.signedArea()) - Math.abs(a.signedArea()));
        expect(outer.isPositive).to.be.false;
        expect(inner.isPositive).to.be.true;
      });
    });

    describe("destroy", () => {
      it("model primitive releases its faces", () => {
        const shape = extruded();
        shape.faces; // Build the world faces first.
        shape.destroy();
        expect(shape.prototypeFaces).to.have.lengthOf(0);
        expect(shape.modelMatrix).to.be.null;
      });

      it("instanced primitive leaves the shared prototype usable", () => {
        const first = sized(CubePrimitive);
        first.faces;
        first.destroy();
        const second = track(sized(CubePrimitive));
        expect(second.faces).to.have.lengthOf(6);
        expect(second.aabb.max.z).to.be.closeTo(50, 0.01);
      });

      it("ring destroys without error, after building faces and caps", () => {
        const shape = ring();
        const { solid } = shape;
        shape.faces;
        shape.caps;
        expect(() => shape.destroy()).to.not.throw();
        expect(solid.modelMatrix).to.be.null;
      });

      it("destroy(false) keeps the children", () => {
        const shape = ring();
        const solid = track(shape.solid);
        track(shape.holes[0]);
        shape.destroy(false);
        expect(solid.modelMatrix).to.not.be.null;
        expect(solid.parent).to.be.null;
      });

      it("fromPolygon3d does not keep the caller's polygon", () => {
        const poly = Polygon3d.fromPolygon(square(50), { elevationZ: 10 });
        const before = poly.points.map(p => [p.x, p.y, p.z]);
        PlanarPolygonPrimitive.fromPolygon3d("test_planar", poly).destroy();
        expect(poly.points.map(p => [p.x, p.y, p.z])).to.deep.equal(before);
        poly.release();
      });
    });

  },
  { displayName: "libGeometry: Geometric Primitives" },
  );
}