/* globals
ClipperLib,
canvas,
CONST,
PIXI,
*/
"use strict";

import { Draw } from "./Draw.js";

/**
 * Class to manage ClipperPaths for multiple polygons.
 */
export class ClipperPaths {
  /**
   * @param paths {ClipperLib.Path[]|Set<ClipperLib.Path>|Map<ClipperLib.Path>}
   * @returns {ClipperPaths}
   */
  constructor(paths = [], { scalingFactor = CONST.CLIPPER_SCALING_FACTOR } = {}) {
    this.paths = [...paths]; // Ensure these are arrays
    this.#scalingFactor = scalingFactor;
  }

  /* Replacement for "instanceof" that works across modules. */

  /** @type {string} */
  static TYPE = "ClipperPaths";

  /** @type {string[]} */
  static TYPE_HIERARCHY = [this.TYPE];

  /**
   * Check if this instance matches a given type name,
   * supporting inheritance from parent classes.
   * @param {string} typeName
   * @returns {boolean}
   */
  is(typeName) { return this.constructor.TYPE_HIERARCHY.includes(typeName); }

  /** @type {number} */
  #scalingFactor = CONST.CLIPPER_SCALING_FACTOR;

  get scalingFactor() { return this.#scalingFactor; }

  /**
   * Multiplies each value by the scaling factor, accounting for any previous scaling factor set.
   * So if value is 5 and #scalingFactor is 1, each point is multiplied by 5.
   * If value is 5 and #scalingFactor is 2, each points is divided by 2 and then multiplied by 5.
   */
  set scalingFactor(value) {
    if ( !value || value < 0 ) throw("ClipperPaths|Scaling factor cannot be 0 or negative.");
    if ( value === this.#scalingFactor ) return;

    const mult = value / this.#scalingFactor;
    for ( const path of this.paths ) {
      for ( const pt of path ) {
        pt.X *= mult;
        pt.Y *= mult;
      }
    }
    this.#scalingFactor = value;
  }



  // ----- NOTE: Static polygon helpers ----- //

  /**
   * Use Clipper to join an array of polygons.
   * @param {PIXI.Polygon[]} polys
   * @param {object} [opts]
   * @param {number} [opts.scalingFactor=100]
   * @returns {PIXI.Polygon[]}
   */
  static unionPolygons(polys, opts) {
    if ( polys.length < 2 ) return polys;
    return this.fromPolygons(polys, opts)
      .union()
      .clean()
      .toPolygons();
  }

  /**
   * Use Clipper to join an array of polygons, using positive fill.
   * @param {PIXI.Polygon[]} polys
   * @param {object} [opts]
   * @param {number} [opts.scalingFactor=100]
   * @returns {PIXI.Polygon[]}
   */
  static combinePolygons(polys, opts) {
    if ( polys.length < 2 ) return polys;
    return this.fromPolygons(polys, opts)
      .combine()
      .clean()
      .toPolygons();
  }

  /**
   * Use Clipper to subtract an array of polygon holes from the polygons.
   * @param {PIXI.Polygon[]} solids
   * @param {PIXI.Polygon[]} holes
   * @param {object} [opts]
   * @param {number} [opts.scalingFactor=100]
   * @returns {PIXI.Polygon[]}
   */
  static diffPolygons(solids, holes, opts) {
    if ( !holes.length ) return solids;
    if ( !solids.length ) return [];

    const solidPaths = this.fromPolygons(solids, opts).union();
    const holePaths = this.fromPolygons(holes, opts).union();
    return holePaths.diffPaths(solidPaths)
      .clean()
      .toPolygons();
  }

  // ----- NOTE: Static conversion helpers ----- //

  static pathToPoints(path, scalingFactor = CONST.CLIPPER_SCALING_FACTOR) {
    const invScale = 1 / scalingFactor;
    return path.map(pt => PIXI.Point.tmp.set(pt.X * invScale, pt.Y * invScale));
  }

  static pointsToPath(pts, scalingFactor = CONST.CLIPPER_SCALING_FACTOR) {
    return pts.map(pt => { return { X: pt.x * scalingFactor, Y: pt.y * scalingFactor }; });
  }

  /**
   * Add an array of point objects as a path to this object.
   * @param {Point[]} pts
   */
  addPathPoints(pts) {
    this.paths.push(this.constructor.pointsToPath(pts, this.scalingFactor));
  }

  /**
   * Determine the best way to represent Clipper paths.
   * @param {ClipperLib.Paths}
   * @returns {PIXI.Polygon|PIXI.Rectangle|ClipperPaths} Return a polygon, rectangle,
   *   or ClipperPaths depending on paths.
   */
  static processPaths(paths) {
    if (paths.length > 1) return new this(paths);

    return this.polygonToRectangle(paths[0]);
  }

  /**
   * Convert an array of polygons to ClipperPaths
   * @param {PIXI.Polygon[]}
   * @returns {ClipperPaths}
   */
  static fromPolygons(polygons, { scalingFactor = CONST.CLIPPER_SCALING_FACTOR } = {}) {
    return new this(polygons.map(p => p.toClipperPoints({scalingFactor})), { scalingFactor });
  }

  /**
   * Flatten a path of X, Y to an array
   * @param {ClipperPoints[]} path
   * @returns {number[]}
   */
  static flattenPath(path) {
    const nPts = path.length;
    const res = new Array(nPts * 2);
    for ( let i = 0, j = 0; i < nPts; i += 1, j += 2 ) {
      const pt = path[i];
      res[j] = pt.X;
      res[j + 1] = pt.Y;
    }
    return res;
  }

  /**
   * Check if polygon can be converted to a rectangle
   * @param {PIXI.Polygon} polygon
   * @returns {PIXI.Polygon|PIXI.Rectangle}
   */
  static polygonToRectangle(polygon) {
    const pts = polygon.points;
    if ( (polygon.isClosed && pts.length !== 10)
      || (!polygon.isClosed && pts.length !== 8) ) return polygon;

    // Layout must be clockwise.
    // Layout options:
    // - 0, 1           2, 3          4, 5          6, 7
    // - left,top       right,top     right,bottom  left,bottom
    // - right,top      right,bottom  left,bottom   left,top
    // - right,bottom   left,bottom   left,top      right,top
    // - left,bottom    left,top      right,top     right,bottom

    if ( (pts[0] === pts[2] && pts[4] === pts[6] && pts[3] === pts[5] && pts[7] === pts[1])
      || (pts[1] === pts[3] && pts[5] === pts[7] && pts[2] === pts[4] && pts[6] === pts[0]) ) {

      const leftX = Math.min(pts[0], pts[2], pts[4], pts[6]);
      const rightX = Math.max(pts[0], pts[2], pts[4], pts[6]);
      const topY = Math.min(pts[1], pts[3], pts[5], pts[7]);
      const bottomY = Math.max(pts[1], pts[3], pts[5], pts[7]);

      return new PIXI.Rectangle(leftX, topY, rightX - leftX, bottomY - topY);
    }

    return polygon;
  }

  /**
   * Convert paths to earcut coordinates.
   * See https://github.com/mapbox/earcut
   * @returns {object} Object with vertices, holes, dimensions = 2.
   */
  toEarcutCoordinates() {
    const out = {
      vertices: [],
      holes: [],
      dimensions: 2
    };
    const paths = this.paths;
    const nPaths = paths.length;
    if ( !nPaths ) return out;

    let numBasePolys = 0;
    this.toPolygons().forEach(poly => {
      if ( poly.isHole ) out.holes.push(poly.points);
      else {
        out.vertices.push(...poly.points);
        numBasePolys += 1;
      }
    });
    // If poly -- hole -- poly, could be fine if second poly encompassed by hole.
    // But multiple independent polys could be an issue.
    if ( numBasePolys > 1 ) console.warn("Earcut may fail with multiple outer polygons.");

    // Concatenate holes and add indices
    const nHoles = out.holes.length;
    if ( nHoles > 0 ) {
      const indices = [];
      let nVertices = out.vertices.length * 0.5;
      for ( let i = 0; i < nHoles; i += 1 ) {
        const hole = out.holes[i];
        const nPts = hole.length * 0.5;
        out.vertices.push(...hole);
        indices.push(nVertices); // Vertices index starts at 0.
        nVertices += nPts;
      }
      out.holes = indices;
    }
    return out;
  }

  /**
   * Convert a flat array with indices of triangles, as in earcut, to ClipperPaths.
   * Each 3 numbers in the indices array correspond to a triangle
   * @param {number[]} vertices
   * @param {number[]} indices
   * @param {number} dimensions     Number of dimensions for the vertices. Z, etc. will be ignored.
   * @returns {ClipperPaths}
   */
  static fromEarcutCoordinates(vertices, indices, dimensions = 2) {
    const cPaths = new this();
    const nIndices = indices.length;
    for ( let i = 0; i < nIndices; ) { // Increment i in the loop
      const path = new Array(3);
      for ( let j = 0; j < 3; j += 1 ) {
        const idx = indices[i] * dimensions;
        const v = { X: vertices[idx], Y: vertices[idx + 1] };
        path[j] = v;
        i += 1;
      }
      cPaths.paths.push(path);
    }
    return cPaths;
  }

  /**
   * Transform these paths with a 3x3 matrix.
   * @param {Matrix} M        3x3 transform matrix
   * @returns {ClipperPaths} New paths
   */
  transform(M, out) {
    out ??= new this.constructor([], { scalingFactor: this.scalingFactor });
    const paths = [];
    this.paths.forEach(path => {
      const pts = this.constructor.pathToPoints(path, this.scalingFactor);
      pts.forEach(pt => M.multiplyPoint2d(pt, pt));
      paths.push(this.constructor.pointsToPath(pts, this.scalingFactor))
    });
    out.paths = paths;
    return out;
  }

  /**
   * Use earcut to triangulate these paths.
   * See https://github.com/mapbox/earcut.
   * @returns {ClipperPaths} Paths constructed from the resulting triangles
   */
  earcut() {
    const coords = this.toEarcutCoordinates();
    const res = PIXI.utils.earcut(coords.vertices, coords.holes, coords.dimensions);
    return this.constructor.fromEarcutCoordinates(coords.vertices, res, coords.dimensions);
  }

  /**
   * Remove paths that have a small area.
   * @param {number} area     Area in pixels^2.
   * @returns {ClipperPaths} New paths object
   */
  trimByArea(area = 1) {
    const scalingFactor = this.scalingFactor;
    const trimmedPaths = this.paths.filter(path => Math.abs(ClipperLib.JS.AreaOfPolygon(path, scalingFactor)) >= area);
    return new this.constructor(trimmedPaths, { scalingFactor });
  }

  /**
   * Calculate the area for this set of paths.
   * Use getter to correspond with PIXI.Polygon.prototype.area and other polygon types.
   * @returns {number}
   */
  get area() {
    return ClipperLib.JS.AreaOfPolygons(this.paths, this.scalingFactor);
  }

  /**
   * Area that matches clipper measurements, so it can be compared with Clipper Polygon versions.
   * Used to match what Clipper would measure as area, by scaling the points.
   * @param {object} [options]
   * @param {number} [scalingFactor]  Scale like with PIXI.Polygon.prototype.toClipperPoints.
   * @returns {number}  Positive if clockwise. (b/c y-axis is reversed in Foundry)
   */
  scaledArea({scalingFactor = CONST.CLIPPER_SCALING_FACTOR} = {}) {
    if ( scalingFactor !== this.scalingFactor ) console.warn("ClipperPaths|scaledArea requested scalingFactor does not match.");
    return this.area;
  }

  /**
   * If the path is single, convert to polygon (or rectangle if possible)
   * @returns {PIXI.Polygon|PIXI.Rectangle|ClipperPaths}
   */
  simplify() {
    if ( this.paths.length > 1 ) return this;
    if ( this.paths.length === 0 ) return new PIXI.Polygon();
    return this.constructor.polygonToRectangle(this.toPolygons()[0]);
  }

  /**
   * Convert this to an array of PIXI.Polygons.
   * @returns {PIXI.Polygons[]}
   */
  toPolygons() {
    return this.paths.map(pts => {
      const poly = PIXI.Polygon.fromClipperPoints(pts, {scalingFactor: this.scalingFactor});
      poly.isHole = !ClipperLib.Clipper.Orientation(pts);

      // Could use reverseSolution but not guaranteed control over that parameter.
      if ( poly.isHole ^ !poly.isPositive ) poly.reverseOrientation();
      return poly;
    });
  }

  simplifyPolygons(type = ClipperLib.PolyFillType.pftNonZero) {
    this.paths = ClipperLib.Clipper.SimplifyPolygons(this.paths, type);
    return this;
  }

  /**
   * Run CleanPolygons on the paths
   * @param {number} cleanDelta   Distance under which to trim adjacent vertices.
   *   Defaults in ClipperJS to 1.415.
   * @returns {ClipperPaths}  A new object.
   */
  clean(cleanDelta) {
    // Ensure no near-infinities
    // Can do this in place b/c near-infinite coordinates will throw errors in Clipper.
    const MAX_SAFE = 1e50;
    for ( const path of this.paths ) {
      path.forEach(pt => {
        if ( pt.X > MAX_SAFE ) pt.X = MAX_SAFE;
        else if ( pt.X < -MAX_SAFE ) pt.X = -MAX_SAFE;

        if ( pt.Y > MAX_SAFE ) pt.Y = MAX_SAFE;
        else if ( pt.Y < -MAX_SAFE ) pt.Y = -MAX_SAFE;
      });
    }

    const scalingFactor = this.scalingFactor;
    const cleanedPaths = ClipperLib.Clipper.CleanPolygons(this.paths, cleanDelta);
    const out = new this.constructor(cleanedPaths, { scalingFactor });

    // Trim any empty paths or broken polygon paths.
    out.paths = out.paths.filter(path => path.length > 2);
    return out;
  }


  /**
   * Execute a Clipper.clipType combination using the polygon as the subject.
   * @param {PIXI.Polygon} polygon          Subject for the clip
   * @param {ClipperLib.ClipType} clipType  ctIntersection: 0, ctUnion: 1, ctDifference: 2, ctXor: 3
   * @param {object} [options]              Options passed to ClipperLib.Clipper().Execute
   * @param {number} [subjFillType]         Fill type for the subject. Defaults to pftEvenOdd.
   * @param {number} [clipFillType]         Fill type for the clip. Defaults to pftEvenOdd.
   * @returns {ClipperPaths} New ClipperPaths object
   */
  _clipperClip(polygon, type, {
    subjFillType = ClipperLib.PolyFillType.pftEvenOdd,
    clipFillType = ClipperLib.PolyFillType.pftEvenOdd } = {}) {

    const scalingFactor = this.scalingFactor;
    const c = new ClipperLib.Clipper();
    const solution = new this.constructor(undefined, { scalingFactor });

    c.AddPath(polygon.toClipperPoints({ scalingFactor }), ClipperLib.PolyType.ptSubject, true);
    c.AddPaths(this.paths, ClipperLib.PolyType.ptClip, true);
    c.Execute(type, solution.paths, subjFillType, clipFillType);

    return solution;
  }

  /**
   * Execute a specific Clipper.clipType combination using this path as the subject
   * @param {ClipperPaths} clip             What to clip
   * @param {ClipperLib.ClipType} clipType  ctIntersection: 0, ctUnion: 1, ctDifference: 2, ctXor: 3
   * @param {object} [options]              Options passed to ClipperLib.Clipper().Execute
   * @param {number} [subjFillType]         Fill type for the subject. Defaults to pftEvenOdd.
   * @param {number} [clipFillType]         Fill type for the clip. Defaults to pftEvenOdd.
   * @returns {ClipperPaths} New ClipperPaths object
   */
  clip(subject, clipType, opts = {}) { return this.constructor.clip(this, subject, { clipType, ...opts}); }



  /**
   * Intersect this set of paths with a polygon as subject.
   * @param {PIXI.Polygon}
   * @returns {ClipperPaths}
   */
  intersectPolygon(polygon) {
    return this._clipperClip(polygon, ClipperLib.ClipType.ctIntersection);
  }

  /**
   * Add a set of paths to this one
   * @param {ClipperPaths} other
   * @returns {ClipperPaths}
   */
  add(other) {
    if ( !other.paths.length ) return this;
    this.paths.push(...other.paths);
    return this;
  }

  /**
   * Intersect this set of paths against another, taking the other as subject.
   * @param {ClipperPaths} other
   * @returns {ClipperPaths}
   */
  intersectPaths(other) {
    const type = ClipperLib.ClipType.ctIntersection;
    const subjFillType = ClipperLib.PolyFillType.pftEvenOdd;
    const clipFillType = ClipperLib.PolyFillType.pftEvenOdd;

    const scalingFactor = this.scalingFactor;
    const c = new ClipperLib.Clipper();
    const solution = new this.constructor(undefined, { scalingFactor });

    c.AddPaths(other.paths, ClipperLib.PolyType.ptSubject, true);
    c.AddPaths(this.paths, ClipperLib.PolyType.ptClip, true);
    c.Execute(type, solution.paths, subjFillType, clipFillType);

    return solution;
  }

  /**
   * Using other as a subject, take the difference of this ClipperPaths.
   * other - this.
   * @param {ClipperPaths} other
   * @returns {ClipperPaths}
   */
  diffPaths(other) {
    const type = ClipperLib.ClipType.ctDifference;
    const subjFillType = ClipperLib.PolyFillType.pftEvenOdd;
    const clipFillType = ClipperLib.PolyFillType.pftEvenOdd;

    const scalingFactor = this.scalingFactor;
    const c = new ClipperLib.Clipper();
    const solution = new this.constructor(undefined, { scalingFactor });

    c.AddPaths(other.paths, ClipperLib.PolyType.ptSubject, true);
    c.AddPaths(this.paths, ClipperLib.PolyType.ptClip, true);
    c.Execute(type, solution.paths, subjFillType, clipFillType);

    return solution;
  }

  /**
   * Using a polygon as a subject, take the difference of this ClipperPaths.
   * @param {PIXI.Polygon} polygon
   * @returns {ClipperPaths}
   */
  diffPolygon(polygon) {
    return this._clipperClip(polygon, ClipperLib.ClipType.ctDifference);
  }

  /**
   * Union the paths.
   * @returns {ClipperPaths}
   */
  union() {
    if ( this.paths.length === 1 ) return this;
    const c = new ClipperLib.Clipper();
    const scalingFactor = this.scalingFactor;
    const union = new this.constructor(undefined, { scalingFactor });
    c.AddPaths(this.paths, ClipperLib.PolyType.ptSubject, true);
    c.Execute(ClipperLib.ClipType.ctUnion,
      union.paths,
      ClipperLib.PolyFillType.pftNonZero,
      ClipperLib.PolyFillType.pftNonZero
      );
    return union;
  }

  /**
   * Union the paths, using a positive fill.
   * This version uses a positive fill type so any overlap is filled.
   * @returns {ClipperPaths}
   */
  combine() {
    if ( this.paths.length === 1 ) return this;

    const scalingFactor = this.scalingFactor;
    const c = new ClipperLib.Clipper();
    const combined = new this.constructor(undefined, { scalingFactor });

    c.AddPaths(this.paths, ClipperLib.PolyType.ptSubject, true);

    // To avoid the checkerboard issue, use a positive fill type so any overlap is filled.
    c.Execute(ClipperLib.ClipType.ctUnion,
      combined.paths,
      ClipperLib.PolyFillType.pftPositive,
      ClipperLib.PolyFillType.pftPositive);

    return combined;
  }

  /**
   * Join paths into a single ClipperPaths object
   * @param {ClipperPaths[]} pathsArr
   * @returns {ClipperPaths}
   */
  static joinPaths(pathsArr) {
    const ln = pathsArr.length;
    if ( !ln ) return undefined;

    const firstPath = pathsArr[0];
    if ( ln === 1 ) return firstPath;

    const scalingFactor = firstPath.scalingFactor;
    const cPaths = new this(firstPath.paths, { scalingFactor });

    for ( let i = 1; i < ln; i += 1 ) {
      const obj = pathsArr[i];
      if ( cPaths.scalingFactor !== obj.scalingFactor ) console.warn("ClipperPaths|combinePaths scalingFactor not equal.");

      cPaths.paths.push(...obj.paths);
    }
    return cPaths;
  }

  /**
   * Combine 2+ ClipperPaths objects using a union with a positive fill.
   * @param {ClipperPaths[]} pathsArr
   * @returns {ClipperPaths}
   */
  static combinePaths(pathsArr) {
    const cPaths = this.joinPaths(pathsArr);
    if ( !cPaths ) return undefined;
    return cPaths.combine();
  }

  /**
   * Execute a Clipper.clipType combination.
   * @param {ClipperPaths} subject          Subject for the clip
   * @param {ClipperPaths} clip             What to clip
   * @param {ClipperLib.ClipType} clipType  ctIntersection: 0, ctUnion: 1, ctDifference: 2, ctXor: 3
   * @param {object} [options]              Options passed to ClipperLib.Clipper().Execute
   * @param {number} [subjFillType]         Fill type for the subject. Defaults to pftEvenOdd: 0. Also pftNonZero: 1, pftPositive: 2, pftNegative: 3
   * @param {number} [clipFillType]         Fill type for the clip. Defaults to pftEvenOdd.
   * @returns {ClipperPaths} New ClipperPaths object
   */
  static clip(subject, clip, {
    clipType = ClipperLib.ClipType.ctUnion,
    subjFillType = ClipperLib.PolyFillType.pftEvenOdd,
    clipFillType = ClipperLib.PolyFillType.pftEvenOdd } = {}) {

    const scalingFactor = subject.scalingFactor;
    const c = new ClipperLib.Clipper();
    const solution = new this(undefined, { scalingFactor });
    c.AddPaths(subject.paths, ClipperLib.PolyType.ptSubject, true);
    if ( clip ) c.AddPaths(clip.paths, ClipperLib.PolyType.ptClip, true);
    c.Execute(clipType, solution.paths, subjFillType, clipFillType);
    return solution;
  }

  /**
   * Pad (or shrink) a clipper object.
   * @param {number} padding
   * @param {object} [options]       Options that affect the padding calculation.
   * @param {number} [miterLimit]    Value of at least 2 used to avoid sharp points.
   * @param {number} [miterType]     Type of joint to use: jtRound, jtSquare, or jtMiter
   * @returns {ClipperPaths} New ClipperPaths object
   */
  pad(padding, { miterLimit = 2, miterType = "jtMiter" } = {}) {
    if ( miterLimit < 2) {
      console.warn("miterLimit for ClipperPaths#pad must be ≥ 2.");
      miterLimit = 2;
    }
    const solution = new ClipperPaths()
    const c = new ClipperLib.ClipperOffset(miterLimit);
    c.AddPaths(this.paths, ClipperLib.JoinType[miterType], ClipperLib.EndType.etClosedPolygon);
    c.Execute(solution.paths, padding * this.scalingFactor);
    return solution;
  }

  /**
   * Draw the clipper paths, to the extent possible
   */
  draw({ graphics = canvas.controls.debug, color = Draw.COLORS.black, width = 1, fill, fillAlpha = 1 } = {}) {
    if ( !fill ) fill = color;
    const polys = this.toPolygons();

    // Sort so holes are last.
    polys.sort((a, b) => a.isHole - b.isHole);
    if ( !polys.length || polys[0].isHole ) return; // All the polys are holes.

    graphics.beginFill(fill, fillAlpha);
    for ( const poly of polys ) {
      if ( poly.isHole ) graphics.beginHole();
      graphics.lineStyle(width, color).drawShape(poly);
      if ( poly.isHole ) graphics.endHole();
    }
    graphics.endFill();
  }
}
console.log("ClipperPaths loaded with simplifyPolygons:", typeof ClipperPaths.prototype.simplifyPolygons);
