/* globals
canvas,
ClipperLib,
CONFIG,
CONST,
foundry,
PIXI,
*/
"use strict";

import { Segment } from "./Segment.js";
import { Ellipse } from "./Ellipse.js";
import { pixelsToGridUnits, gridUnitsToPixels } from "./util.js";
import { GEOMETRY_LIB_ID } from "./const.js";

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
   * Create a rectangle the way the Foundry v14 rectangle region shape defines it.
   * The origin is the location of the anchor point. The anchor is a fraction of the width and height:
   * (0, 0) is the top left corner, (0.5, 0.5) the center, (1, 1) the bottom right. The rectangle turns
   * about the anchor, which stays at the origin.
   * @param {object} origin           Location of the anchor point; x, y
   * @param {object} anchor           Anchor as a fraction of width and height; x, y (Foundry's anchorX, anchorY)
   * @param {number} width            Extent along x, before rotation
   * @param {number} height           Extent along y, before rotation
   * @param {number} [rotation=0]     Radians, about the origin. (Foundry's shape data stores degrees.)
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  static rectangleFromAnchor(origin, anchor, width, height, rotation = 0, out) {
    using topLeft = PIXI.Point.tmp;
    origin.subtract(anchor.multiply({ x: width, y: height }, topLeft), topLeft); // origin - (anchor * { width, height})
    out = this.rectangleFromTopLeft(topLeft, width, height, out);
    return rotation ? this.rotateFromPoint(out, rotation, origin, out) : out;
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
        arcCircle = this.roundConeCircle(apex, radius);
        arcStartAngle = Math.normalizeRadians(rotation - (theta / 2));
        arcEndAngle = arcStartAngle + theta;
        break;

      case "semicircle":
        arcCircle = this.semiCircleConeCircle(apex, radius, theta, rotation);
        arcStartAngle = Math.normalizeRadians(rotation - Math.PI_1_2);
        arcEndAngle = arcStartAngle + Math.PI;
        break;

      default: throw new Error("Cone type not recognized.");
    }

    // Construct the arc polygon.
    density ||= PIXI.Circle.approximateVertexDensity(arcCircle.radius);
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
    using anchorPt = anchor ? anchor.clone() : polygon.center;
    const c = this.#snap(Math.cos(angle));
    const s = this.#snap(Math.sin(angle));
    using delta = PIXI.Point.tmp;
    using mapPt = PIXI.Point.tmp; // Map only needs a temporary point.
    return this.#map(polygon, out, pt => {
      pt.subtract(anchorPt, delta);
      return mapPt.set(
        anchorPt.x + (delta.x * c) - (delta.y * s),
        anchorPt.y + (delta.x * s) + (delta.y * c),
      );
    });
  }

  /**
   * Translate a polygon by the vector from the anchor to a destination.
   * That is, a polygon point located at the anchor ends up at the destination.
   * @param {PIXI.Polygon} polygon
   * @param {PIXI.Point} destination      Ending location of the move
   * @param {PIXI.Point} [anchor]         Starting location of the move. Defaults to the polygon centroid.
   * @param {PIXI.Polygon} [out]
   * @returns {PIXI.Polygon}
   */
  static translateFromPoint(polygon, destination, anchor, out) {
    using anchorPt = anchor ? anchor.clone() : polygon.center;
    using delta = destination.subtract(anchorPt);
    using tmpPt = PIXI.Point.tmp;
    return this.#map(polygon, out, pt => pt.add(delta, tmpPt));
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
    using anchorPt = anchor ? anchor.clone() : polygon.center;
    using scale = PIXI.Point.tmp.set(scaleX, scaleY);
    using delta = PIXI.Point.tmp;
    using mapPt = PIXI.Point.tmp;
    return this.#map(polygon, out, pt => {
      pt.subtract(anchorPt, delta).multiply(scale, delta);
      return pt.add(delta, mapPt); // Map only needs a temporary point.
    });
  }

  // ----- NOTE: From Region Shapes ----- //

  /**
   * Each method can take a region shape data object directly. Its parameters thus
   * mimic that of the shape data. Alternative parameters are provided to avoid unnecessary coercions.
   * (degrees <> radians and pixel units <> grid units)
   */

  /**
   * Switch between region shapes.
   * @param {RegionShapeData|object} shapeData
   * @param {string} shapeData.type
   * @returns {(PIXI.Polygon|PIXI.Circle|Ellipse|PIXI.Polygon)[]}
   */
  static fromRegionShape(shapeData) {
    try {
      switch ( shapeData.type ) {
        case "cone": return this.fromConeShape(shapeData);
        case "rectangle": return this.fromRectangleShape(shapeData);
        case "circle": return this.fromCircleShape(shapeData);
        case "ellipse": return this.fromEllipseShape(shapeData);
        case "line": return this.fromLineShape(shapeData);
        case "emanation": return this.fromEmanationShape(shapeData);
        case "polygon": return this.fromPolygonShape(shapeData);
        case "grid": return this.fromGridShape(shapeData);
        case "ring": return this.fromRingShape(shapeData);
        // Let it throw error for now: case "token": return shapeData.polygons.map(p => p.clone())
        default: throw Error("ShapeBuilder.fromRegionShape|Shape not recognized.");
      }
    } catch(err) {
      console.error(err, { shapeData });
      return shapeData.polygons.map(p => p.clone());
    }
  }

  /**
   * Region shape as polygons. Solids are positive; inner holes are negative.
   * The region shape's own `hole` flag is left to the caller.
   * @returns {PIXI.Polygon[]} New polygons, safe to modify.
   */
  static polygonsFromRegionShape(shapeData, { density } = {}) {
    const polys = this.fromRegionShape(shapeData)
      .map(s => s instanceof PIXI.Polygon ? s : s.toPolygon({ density }))
      .filter(p => p.points.length >= 6);
    if ( polys.length === 1 && !polys[0].isPositive ) polys[0].reverseOrientation();
    return polys;
  }

  /**
   * Polygon region shape.
   * @param {PolygonShapeData|object} opts
   * @param {number[]} [opts.points]
   * @param {number<degrees>} [opts.rotation]
   * @param {number<radians>} [opts.rotationRad]
   * @returns {PIXI.Polygon[]}
   */
  static fromPolygonShape({
    points,

    // Grid units, degrees
    rotation,

    // Pixel units, radians
    rotationRad,

  } = {}) {

    const poly = new PIXI.Polygon(points);
    rotationRad ??= Math.toRadians(rotation || 0);
    if ( rotationRad ) this.rotateFromPoint(poly, rotationRad, undefined, poly);
    const Paths = CONFIG[GEOMETRY_LIB_ID].CONFIG.ClipperPaths;
    return Paths.fromPolygons([poly]).simplifyPolygons().toPolygons();
  }

  /**
   * Line region shape.
   * @param {LineShapeData|object} opts
   * @param {number} [opts.x]
   * @param {number} [opts.y]
   * @param {boolean} [opts.gridBased]            Should the shape follow grid rules?
   *
   * @param {number<degrees>} [opts.rotation]
   * @param {number<radians>} [opts.rotationRad]
   *
   * @param {number<grid units>} [opts.widthGridded]
   * @param {number<pixel units>} [opts.width]
   *
   * @param {number<grid units>} [opts.lengthGridded]
   * @param {number<pixel units>} [opts.length]
   * @returns {PIXI.Polygon}

   */
  static fromLineShape({
    x, y,
    gridBased = false,

    // Grid units, degrees
    rotation,
    widthGridded,
    lengthGridded,

    // Pixel units, radians
    rotationRad,
    width,
    length,

    } = {}) {

    using origin = PIXI.Point.tmp.set(x, y);
    if ( gridBased ) {
      lengthGridded ??= pixelsToGridUnits(length);
      widthGridded ??= pixelsToGridUnits(width);
      rotation ??= Math.toDegrees(rotationRad|| 0);

      return [new PIXI.Polygon(canvas.grid.getLine(origin, lengthGridded, widthGridded, rotation))];

    } else {
      rotationRad ??= Math.toRadians(rotation  || 0);
      length ??= gridUnitsToPixels(lengthGridded);
      width ??= gridUnitsToPixels(widthGridded);
      return [this.rectangularRayFromPoint(origin, rotationRad, length, width)];
    }
  }

  /**
   * Cone region shape.
   * @param {ConeShapeData|object} opts
   * @param {number} [opts.x]
   * @param {number} [opts.y]
   * @param {"round"|"flat"|"semicircle"} [opts.curvature]
   * @param {number} [opts.density]
   * @param {boolean} [opts.gridBased]            Should the shape follow grid rules?
   *
   * @param {number<degrees>} [opts.rotation]
   * @param {number<radians>} [opts.rotationRad]
   *
   * @param {number<degrees>} [opts.angle]
   * @param {number<radians>} [opts.angleRad]
   *
   * @param {number<grid units>} [opts.radiusGridded]
   * @param {number<pixel units>} [radius]
   *
   * @returns {PIXI.Polygon}
   */
  static fromConeShape({
      x, y,
      curvature = "round",
      gridBased = false,
      density,

      // Grid units, degrees
      angle,
      radiusGridded,
      rotation,

      // Pixel units, radians
      angleRad,
      rotationRad,
      radius,
    } = {}) {

    angle ??= (typeof angleRad === "undefined") ? 60 : Math.toDegrees(angleRad);
    rotation ??= Math.toDegrees(rotationRad ?? 0);
    angleRad ??= Math.toRadians(angle);
    rotationRad ??= Math.toRadians(rotation);
    radius ??= gridUnitsToPixels(radiusGridded);
    if ( radius <= 0 || angle <= 0 ) return [];

    // Foundry treats a semicircle of 180° or more as a round cone.
    if ( curvature === "semicircle" && angle >= 180 ) curvature = "round";

    using apex = PIXI.Point.tmp.set(x, y);

    // As in ConeShapeData#_createRay, the center ray of a gridded flat or semicircle cone
    // follows grid rules. Take its true length and direction.
    const grid = canvas.scene.grid;
    if ( gridBased && !grid.isGridless && curvature !== "round" ) {
      const tip = grid.getTranslatedPoint({ x, y }, rotation, pixelsToGridUnits(radius));
      radius = Math.hypot(tip.x - x, tip.y - y);
      rotationRad = Math.atan2(tip.y - y, tip.x - x);
    }

    // Flat cones are a triangle. Gridless cones use our own construction.
    if ( curvature === "flat" || !gridBased ) {
      return [this.construct2dConeShape(apex, radius, angleRad, rotationRad, curvature, density)];
    }

    if ( curvature === "semicircle" ) {
      return [this._griddedSemicircleCone(apex, radius, angleRad, rotationRad, rotation)];
    }

    const points = grid.getCone({ x, y }, pixelsToGridUnits(radius), rotation, angle);
    return [new PIXI.Polygon(points)];
  }

  /**
   * Semicircle cone following grid rules, as in ConeShapeData#_createClipperPolyTree.
   * @param {PIXI.Point} apex       Origin of the cone
   * @param {number} radius         Pixels from the apex to the far point of the arc
   * @param {number} angleRad       Cone angle, in radians; less than π
   * @param {number} rotationRad    Cone rotation, in radians
   * @param {number} rotation       Cone rotation, in degrees
   * @returns {PIXI.Polygon}
   */
  static _griddedSemicircleCone(apex, radius, angleRad, rotationRad, rotation) {
    const grid = canvas.scene.grid;

    // Slope of Foundry's intersecting line; 1 (45°) except on hex grids.
    let k = 1;
    if ( grid.isHexagonal ) {
      const v = grid.getTranslatedPoint({ x: 0, y: 0 }, rotation, 1);
      const w = grid.getTranslatedPoint({ x: 0, y: 0 }, rotation + 90, 1);
      k = Math.hypot(v.x, v.y) / Math.hypot(w.x, w.y);
    }

    using tip = apex.fromAngle(rotationRad, radius);
    using center = apex.fromAngle(rotationRad, radius / (1 + (k * Math.tan(angleRad / 2))));

    // The arc radius is measured with the grid's distance rules, in grid units.
    const distance = grid.measurePath([center, tip]).distance;
    const points = grid.getCone({ x: center.x, y: center.y }, distance, rotation, 180);
    if ( points.length ) points[0] = { x: apex.x, y: apex.y };
    return new PIXI.Polygon(points);
  }

  /**
   * Rectangle region shape.
   * @param {RectangleShapeData|object} opts
   * @param {number} [opts.x]
   * @param {number} [opts.y]
   * @param {number} [opts.anchorX]       Anchor point: 0,0 for TL, 0.5,0.5 for center, 1,1 for BR
   * @param {number} [opts.anchorY]
   * @param {boolean} [opts.gridBased]            Should the shape follow grid rules?
   *
   * @param {number<degrees>} [opts.rotation]
   * @param {number<radians>} [opts.rotationRad]
   *
   * @param {number<degrees>} [opts.angle]
   * @param {number<radians>} [opts.angleRad]
   *
   * @param {number<grid units>} [opts.radiusGridded]
   * @param {number<pixel units>} [opts.radius]
   *
   * @returns {PIXI.Polygon}
   */
  static fromRectangleShape({
    x, y,
    anchorX, anchorY,
    gridBased = false,

    // Grid units, degrees
    heightGridded,
    widthGridded,
    rotation,

    // Pixel units, radians
    rotationRad,
    height,
    width,
  } = {}) {

    using origin = PIXI.Point.tmp.set(x, y);
    using anchor = PIXI.Point.tmp.set(anchorX, anchorY);
    if ( gridBased ) {
      heightGridded ??= pixelsToGridUnits(height);
      widthGridded ??= pixelsToGridUnits(width);
      rotation ??= Math.toDegrees(rotationRad || 0);
      return [new PIXI.Polygon(canvas.grid.getRectangle(origin, widthGridded, heightGridded, anchor, rotation))];
    } else {
      height ??= gridUnitsToPixels(heightGridded);
      width ??= gridUnitsToPixels(widthGridded);
      rotationRad ??= Math.toRadians(rotation || 0);
      return [this.rectangleFromAnchor(origin, anchor, width, height, rotationRad)];
    }
  }

  /**
   * Circle region shape.
   * @param {CircleShapeData|object} opts
   * @param {number} [opts.x]
   * @param {number} [opts.y]
   * @param {boolean} [opts.gridBased]            Should the shape follow grid rules?
   *
   * @param {number<degrees>} [opts.radius]
   * @param {number<radians>} [opts.radiusRad]
   *
   * @returns {PIXI.Circle}
   */
  static fromCircleShape({
    x, y,
    gridBased = false,

    // Grid units, degrees
    radiusGridded,

    // Pixel units, radians
    radius,
  } = {}) {

    if ( gridBased ) {
      using origin = PIXI.Point.tmp.set(x, y);
      radiusGridded ??= pixelsToGridUnits(radius);
      return [new PIXI.Polygon(canvas.grid.getCircle(origin, radiusGridded))];
    } else {
      radius ??= gridUnitsToPixels(radiusGridded);
      return [new PIXI.Circle(x, y, radius)];
    }
  }

  /**
   * Ellipse region shape.
   * @param {RectangleShapeData|object} opts
   * @param {number} [opts.x]
   * @param {number} [opts.y]
   * @param {boolean} [opts.gridBased]            Should the shape follow grid rules?
   *
   * @param {number<degrees>} [opts.rotation]
   * @param {number<radians>} [opts.rotationRad]
   *
   * @param {number<grid units>} [opts.radiusXGridded]
   * @param {number<pixel units>} [opts.radiusX]
   *
   * @param {number<grid units>} [opts.radiusYGridded]
   * @param {number<pixel units>} [opts.radiusY]
   *
   * @returns {PIXI.Polygon|Ellipse}
   */
  static fromEllipseShape({
    x, y,
    gridBased = false,

    // Grid units, degrees
    radiusXGridded,
    radiusYGridded,
    rotation,

    // Pixel units, radians
    radiusX,
    radiusY,
    rotationRad,
  } = {}) {

    if ( gridBased ) {
      using origin = PIXI.Point.tmp.set(x, y);
      radiusXGridded ??= pixelsToGridUnits(radiusX);
      radiusYGridded ??= pixelsToGridUnits(radiusY);
      rotation ??= Math.toDegrees(rotationRad || 0);
      return [new PIXI.Polygon(canvas.grid.getEllipse(origin, radiusXGridded, radiusYGridded, rotation))];
    } else {
      rotationRad ??= Math.toRadians(rotation || 0);
      radiusX ??= gridUnitsToPixels(radiusXGridded);
      radiusY ??= gridUnitsToPixels(radiusYGridded);
      return [new Ellipse(x, y, radiusX, radiusY, { radians: rotationRad, rotation })];
    }
  }

  /**
   * Emanation (rounded rectangle) region shape.
   * Does not handle holes.
   * @param {EmanationShapeData|object} opts
   * @param {boolean} [opts.gridBased]            Should the shape follow grid rules?
   *
   * @param {number<degrees>} [opts.rotation]
   * @param {number<radians>} [opts.rotationRad]
   *
   * @param {number<grid units>} [opts.radiusGridded]
   * @param {number<pixel units>} [opts.radius]
   *
   * // Base
   * @param {object} [opts.base]
   * @param {number} [opts.base.height]           Height (y) of token as multiple of grid space
   * @param {number} [opts.base.width]            Width (x) of token as multiple of grid space
   * @param {number} [opts.base.x]
   * @param {number} [opts.base.y]
   * @param {"token"|"circle"|"ellipse"|"rectangle"|"line"|other} [opts.base.type]
   *
   * @param {number<degrees>} [opts.base.rotation]
   * @param {number<radians>} [opts.base.rotationRad]
   *

   *
   * @returns {PIXI.Polygon}
   */
  static fromEmanationShape({
    x, y,
    gridBased = false,

    rotation,
    rotationRad,

    radiusGridded,
    radius,

    base,

  } = {}) {
    // From EmanationShapeData#_createClipperPolyTree
    // translate the base shape to match the x,y values.
    if ( !base ) return [new PIXI.Polygon()];

    // If no radius, use the token shape as the base size.
    radius ??= gridUnitsToPixels(radiusGridded);
    if ( radius <= 0 ) {
      if ( base.hole ) return [new PIXI.Polygon()];
      return foundry.data.PolygonTree.fromClipperPolyTree(base.clipperPolyTree).polygons;
    }

    // Determine the grid status of the base.
    const grid = gridBased ? canvas.scene.grid : canvas.scene.gridlessGrid;
    base = base.type === "token" ? base._getTokenShape() : base;
    const baseGrid = base.gridBased ? base.grid : base.gridlessGrid;
    x ??= base.x;
    y ??= base.y;

    // Circle
    if ( (base.type === "circle") && (baseGrid.isGridless === grid.isGridless)
      && (!grid.isSquare || ((grid.diagonals !== CONST.GRID_DIAGONALS.ALTERNATING_1)
      && (grid.diagonals !== CONST.GRID_DIAGONALS.ALTERNATING_2))) ) {
      const range = pixelsToGridUnits(base.radius + radius);
      return [new PIXI.Polygon(grid.getCircle({x, y}, range))];
    }

    let minkowskiSum;

    // Euclidean ellipse.

    if ( (base.type === "ellipse") && baseGrid.isGridless && grid.isGridless ) {
      if ( typeof rotationRad === "undefined" ) {
        if ( typeof rotation === "undefined" ) rotationRad = Math.toRadians(base.rotation || 0);
        else rotationRad = Math.toRadians(rotation || 0);
      }

      const r1 = base.radiusX;
      const r2 = base.radiusY;
      const r3 = radius;
      const maxR = Math.max(r1, r2) + r3;
      const n = Math.max(Math.ceil(Math.PI / Math.acos(Math.max(maxR - 0.25, 0) / maxR)), 4);
      const points = new Array(n);
      const cos = Math.cos(rotationRad);
      const sin = Math.sin(rotationRad);
      for ( let i = 0, j = 0; i < n; i++ ) {
        const a = 2 * Math.PI * (i / n);
        const c = Math.cos(a);
        const s = Math.sin(a);
        const nx = c * r2;
        const ny = s * r1;
        const nd = Math.hypot(nx, ny);
        const dx = (c * r1) + (nx / nd * r3);
        const dy = (s * r2) + (ny / nd * r3);
        points[j++] = x + ((cos * dx) - (sin * dy));
        points[j++] = y + ((sin * dx) + (cos * dy));
      }
      return [new PIXI.Polygon(points)];
    }

    // Rounded rectangle / line
    else if ( (base.type === "rectangle") || (base.type === "line") ) {
      const range = pixelsToGridUnits(radius);
      using origin = PIXI.Point.tmp.set(x, y);
      const poly = this.translateFromPoint(base.polygons[0], origin);
      const [x0, y0, x1, y1, x2, y2, x3, y3] = poly.points;
      if ( typeof rotation === "undefined" ) {
        if ( typeof rotationRad === "undefined" ) rotation = base.rotation || 0;
        else rotation = Math.toDegrees(rotationRad || 0);
      }
      return [new PIXI.Polygon([
        ...grid.getCone({x: x0, y: y0}, range, rotation + 225, 90).slice(1),
        ...grid.getCone({x: x1, y: y1}, range, rotation + 315, 90).slice(1),
        ...grid.getCone({x: x2, y: y2}, range, rotation + 45, 90).slice(1),
        ...grid.getCone({x: x3, y: y3}, range, rotation + 135, 90).slice(1)
      ])];
    }

    // Any other shape type
    else {
      const tokenPath = base.clipperPaths[0];
      const distancePixels = grid.size / grid.distance;
      const range = radius / distancePixels;

      // Compute the path of the emanation circle
      const emanationPath = [];
      for ( const {x, y} of grid.getCircle({x: 0, y: 0}, range) ) {
        emanationPath.push({
          X: Math.round(x * CONST.CLIPPER_SCALING_FACTOR),
          Y: Math.round(y * CONST.CLIPPER_SCALING_FACTOR)
        });
      }

      // Compute the Minkowski sum of the token's shape and the emanation circle
      const intermediateSolution = ClipperLib.Clipper.MinkowskiSum(emanationPath, tokenPath, true);

      // The intermediate solution is broken, we need to fix it
      const solution = new ClipperLib.PolyTree();
      const clipper = new ClipperLib.Clipper();
      clipper.StrictlySimple = true;
      clipper.AddPaths(intermediateSolution, ClipperLib.PolyType.ptSubject, true);
      clipper.Execute(ClipperLib.ClipType.ctUnion, solution, ClipperLib.PolyFillType.pftEvenOdd,
        ClipperLib.PolyFillType.pftEvenOdd);
      minkowskiSum = solution.Childs()[0].Contour();
    }

    // Ignoring holes for now.
    // Convert to a polygon.
    const ClipperPaths = CONFIG[GEOMETRY_LIB_ID].CONFIG.ClipperPaths;
    const path = new ClipperPaths([minkowskiSum]);
    return path.toPolygons();
  }

  /**
   * Grid region shape.
   * @param {GridShapeData|object} opts
   * @param {object[]} offsets            Array of { i, j } offset points.
   * @param {number<degrees>} rotation             Currently unused
   * @param {number<radians>} rotationRad          Currently unused
   * @returns {PIXI.Polygon[]}
   */
  static fromGridShape({
    offsets, // Array of [{ i, j }]

    // rotation, // Currently unused.
    // rotationRad, // Currently unused.

  } = {}) {
    // From GridShape#_createClipperPolyTree
    if ( offsets.length === 0 ) return [new PIXI.Polygon()];
    if ( offsets.length === 1 ) return [new PIXI.Polygon(canvas.grid.getVertices(offsets[0]))];

    const polys = [];
    const vertices = canvas.grid.getShape();
    const n = vertices.length * 2;

    for ( const offset of offsets ) {
      const center = canvas.grid.getCenterPoint(offset);
      const pts = new Array(n);
      let i = 0;
      for ( const vertex of vertices ) {
        pts[i++] = center.x + vertex.x;
        pts[i++] = center.y + vertex.y;
      }
      polys.push(new PIXI.Polygon(pts));
    }

    const ClipperPaths = CONFIG[GEOMETRY_LIB_ID].CONFIG.ClipperPaths;
    return ClipperPaths.combinePolygons(polys);
  }

  /**
   * Ring region shape.
   * @param {GridShapeData|object} opts
   * @param {object[]} offsets            Array of { i, j } offset points.
   * @param {number<degrees>} rotation             Currently unused
   * @param {number<radians>} rotationRad          Currently unused
   * @returns {PIXI.Polygon[]}
   */
  static fromRingShape({
    x, y,
    gridBased = false,
    // density, // Currently unused.

    // Grid units, degrees
    innerWidthGridded,
    outerWidthGridded,
    radiusGridded,

    // Pixel units, radians
    innerWidth,
    outerWidth,
    radius,

  } = {}) {

    const grid = gridBased ? canvas.scene.grid : canvas.scene.gridlessGrid;
    radiusGridded ??= pixelsToGridUnits(radius);
    innerWidthGridded ??= pixelsToGridUnits(innerWidth);
    outerWidthGridded ??= pixelsToGridUnits(outerWidth);
    const [inner, outer] = grid.getRing({ x, y }, radiusGridded, innerWidthGridded, outerWidthGridded)
      .map(arr => new PIXI.Polygon(arr));

    // Foundry returns both as positive. The inner ring must be negative to act as a hole.
    if ( !outer || outer.points.length < 6 ) return [];
    if ( !inner || inner.points.length < 6 ) return [outer]; // No hole, e.g., zero inner radius.
    if ( inner.isPositive ) inner.reverseOrientation();
    return [outer, inner];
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

  /** Apply fn(x, y) => { x, y } to every point; handle out === polygon. */
  static #map(polygon, out, fn) {
    const n = polygon.points.length;
    out ??= new PIXI.Polygon();
    out.points.length = n;
    let i = 0;
    for ( const pt of polygon.iteratePoints() ) {
      const res = fn(pt);
      out.points[i++] = res.x;
      out.points[i++] = res.y;
    }

    out.closeStroke = polygon.closeStroke;
    this.#refresh(out);
    return out;
  }
}
