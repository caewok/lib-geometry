/* globals
canvas,
CONFIG,
CONST,
PIXI,
*/
/* eslint no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] */
"use strict";

// Geometry
import { PlaceableGeometry } from "./PlaceableGeometry.js";
import {
  SpherePrimitive,
  CubePrimitive,
  CylinderPrimitive,
  HexagonCylinderPrimitive
  } from "./InstancedGeometricPrimitive.js";
import { ExtrudedPolygonPrimitive } from "./ModelGeometricPrimitive.js";

// LibGeometry
import { GEOMETRY_LIB_ID } from "../const.js";
import { NULL_SET } from "../util.js";
import { Point3d } from "../3d/Point3d.js";
import { getHexagonalShape } from "../placeable_vertices/BasicVertices.js";
import { AABB3d } from "../3d/AABB3d.js";
import { mix } from "../mixwith.js";

/*
const TRACKER_TYPES = {
  shape: [
    "shape",
    "refreshShape",
  ],
  level: ["level"],
  positionXY: [
    "x",
    "y",
    "refreshPosition",
  ],
  elevation: ["elevation", "refreshElevation"],
  scale: [
    "width",
    "height",
    "refreshSize",
  ],

  disposition: [
    "disposition",
  ],
};
*/

/**
 * Subclass handler
 */
export const GeometrySubclassMixin = superclass => class extends superclass {

  /** @type {CanvasDocument} */
  placeableDocument;

  /**
   * @param {CanvasDocument} placeable
   */
  constructor(placeableDocument) {
    super();
    this.placeableDocument = placeableDocument;

    // Set up subclass access for keys not explicitly defined on the prototype.
    const proto = Object.getPrototypeOf(this);
    for ( const key of Object.keys(this.constructor.SUBCLASSES) ) {
      if ( Object.getOwnPropertyDescriptor(proto, key)?.get ) continue;
      Object.defineProperty(this, key, {
        get: () => this._getSubclass(key),
        enumerable: true,
        configurable: true,
      });
    }
  }

  /**
   * Subclass holder.
   */
  #subclasses = {}

  /**
   * Retrieve or instantiate a subclass geometry by key.
   * @param {string} key
   * @returns {PlaceableGeometry}
   */
  _getSubclass(key) {
    return (this.#subclasses[key] ||= this.constructor._createSubclass(key, this.placeableDocument));
  }

  /** @type {boolean} */
  static HAS_SUBTYPES = true;

  // Defined by subclass
  static SUBCLASSES = {};

  static _createSubclass(type, doc) {
    const out = new this.SUBCLASSES[type](doc);
    out.initialize();
    return out;
  }

  _iterateSubclasses(methodName, ...args) {
    for ( const key of Object.keys(this.#subclasses) ) this.#subclasses[key][methodName](...args);
  }

  _iterateGeometriesBoolean(methodName, ...args) {
    let out = false;
    for ( const key of Object.keys(this.#subclasses) ) {
      const res = this.#subclasses[key][methodName](...args);
      out ||= res;
    }
    return out;
  }

  initialize() { this._iterateSubclasses("initialize"); }

  destroy() {
    this._iterateSubclasses("destroy");
    this.#subclasses = {};
  }

  update(updateKeys) {
    if ( this._iterateGeometriesBoolean("update", updateKeys) ) {
      this._update(); // For AABB and updateCount.
      return true;
    }
    return false;
  }

  updateCount = 0;

  _update() {
    this.calculateAABB(); // Don't need to reiterate geometries again.
    this.updateCount += 1;
  }

  syncTransforms() {
    this._iterateSubclasses("syncTransforms");
  }

  forceUpdate() {
    this._iterateSubclasses("forceUpdate");
    this._update(); // For AABB and updateCount.
  }

  // ----- NOTE: AABB ----- //

  calculateAABB() {
    this._iterateSubclasses("calculateAABB");
  }
}


/**
 * Mostly static methods used to calculate values from the placeable document.
 */
const TokenDocumentCalculationsMixin = superclass => class extends superclass {

  /** @type {string} */
  static PLACEABLE_NAME = "Token";

  /** @type {string} */
  static LAYER = "tokens";

  /** @type {Token} */
  get token() { return this.placeableDocument.object; }

  get isConstrained() {
    const token = this.token;
    if ( !token ) return false;
    return this.token.isConstrainedTokenBorder;
  }

  get isConstrainedLit() {
    const token = this.token;
    if ( !token ) return false;
    const lit = token.litTokenBorder;
    return !lit || !token.constrainedTokenBorder.equals(lit);
  }

  get isConstrainedBrightLit() {
    const token = this.token;
    if ( !token ) return false;
    const lit = token.brightLitTokenBorder;
    return !lit || !token.constrainedTokenBorder.equals(lit);
  }

  // ----- NOTE: Opacity and Levels ----- //

  /**
   * How opaque is this geometry?
   * @param {CONST.WALL_RESTRICTION_TYPES} type
   * @param {object} ctx
   * @returns {number} Value between 1 (opaque) and 0 (transparent)
   */
  opacity(type = "sight", ctx) {
    return CONFIG[GEOMETRY_LIB_ID].CONFIG.opacity.get(type, this.placeableDocument, ctx);
  }

  /**
   * Does this geometry currently block a given sense type?
   * @param {CONST.WALL_RESTRICTION_TYPES} [senseType="sight"]
   * @returns {boolean}
   */
  blocksSense(senseType = "sight") { return this.opacity(senseType) > 0; }

  /**
   * Does this placeable exist on this level?
   * @param {string} levelId
   * @returns {boolean}
   */
  isPresentAtLevel(levelId) {
    const lvl = canvas.scene.levels.get(levelId);
    if ( !lvl ) return !levelId;

    // For tokens, if they either are at the level or at a level viewable by this level, then
    // they would be present.
    const docLevel = this.placeableDocument.level;
    return docLevel === levelId || lvl.visibility.levels.has(docLevel);
  }

  /**
   * Does this token block with respect to a movement token?
   * @param {TokenDocument} [subjectTokenD]       Token doing the movement or viewing
   * @param {TokenBlockingConfig} [blockingCfg]
   * @returns {boolean}
   */
  couldBlock({ senseType = "move", levelId, subjectTokenD, ...blockingCfg } = {} ) {
    if ( !this.isPresentAtLevel(levelId) || !this.blocksSense(senseType) ) return false;
    return this.constructor.tokenBlocks(this.placeableDocument, subjectTokenD, blockingCfg);
  }

  // ----- NOTE: AABB ----- //

  // AABB required for Quadtree.
  aabb = new AABB3d();

  /**
   * Determine the token top and bottom elevations, accounting for spacer.
   * @param {TokenDocument} tokenD
   * @returns {object}
   * - @param {number} topZ
   * - @param {number} bottomZ
   */
  get elevationZ() {
    const elevs = super.elevationZ;
    elevs.topZ -= this.constructor.SPACER;
    elevs.bottomZ -= this.constructor.SPACER;
    return elevs;
  }

  // ----- NOTE: Static methods -----

  static SPACER = 2; // Shrink tokens slightly to avoid z-fighting with walls and tiles.

  /**
   * Determine the token 3d dimensions, in pixel units.
   * @param {TokenDocument} tokenD
   * @returns {Point3d} x: width, y: height, z: zHeight
   */
  static tokenDimensions(tokenD, out) {
    out ??= Point3d.tmp;
    const { width, height } = tokenD.getSize(); // Multiplier, e.g. 1, 2, or 3.
    const zHeight = tokenD.verticalHeightZ;
    return out.set(
      width - this.SPACER,
      height - this.SPACER,
      zHeight - this.SPACER,
    );
  }

  /**
   * Determine the token center, in pixel units.
   * @param {TokenDocument} tokenD
   * @returns {Point3d}
   * @prop {number} x       In x direction
   * @prop {number} y      In y direction
   * @prop {number} z     In z direction
   */
  static tokenCenter(tokenD, out) {
    out ??= Point3d.tmp;
    const { x, y, topZ, bottomZ } = tokenD;
    const { width, height } = tokenD.getSize();
    const z = bottomZ + ((topZ - bottomZ) * 0.5);
    return out.set(x + (width * 0.5), y + (height * 0.5), z);
  }

  /**
   * Does the token block with respect to a movement token?
   * @param {TokenDocument} tokenD           Token to test for whether it could block
   * @param {TokenDocument} [subjectTokenD]       Token doing the movement or viewing
   * @param {TokenBlockingConfig} blockingCfg
   * @returns {boolean}
   */
  static tokenBlocks(tokenD, subjectTokenD, blockingCfg = {}) {
    if ( tokenD.document ) tokenD = tokenD.document;
    if ( subjectTokenD?.document ) subjectTokenD = subjectTokenD.document;

    // Hidden tokens don't block.
    if ( tokenD.hidden ) return false;

    // Don't block self. Note this is ignored if no subject token.
    if ( subjectTokenD === tokenD ) return false;

    // Exclude certain token statuses.
    blockingCfg.excludedStatuses ??= NULL_SET;
    if ( tokenD.actor
      && tokenD.actor.statuses.intersects(blockingCfg.excludedStatuses) ) return false;

    // Tests for dead tokens.
    if ( !blockingCfg.dead && CONFIG[GEOMETRY_LIB_ID].CONFIG.tokenIsDead(tokenD) ) return false;

    // Tests for live tokens.
    if ( CONFIG[GEOMETRY_LIB_ID].CONFIG.tokenIsAlive(tokenD) ) {
      if ( !blockingCfg.live ) return false;
      if ( !blockingCfg.prone && tokenD.isProne ) return false;

      // Compare disposition to subject token.
      if ( subjectTokenD ) {
        if ( !blockingCfg.enemies && CONFIG[GEOMETRY_LIB_ID].CONFIG.tokenIsEnemy(subjectTokenD, tokenD) ) return false;
        if ( !blockingCfg.allies && CONFIG[GEOMETRY_LIB_ID].CONFIG.tokenIsAlly(subjectTokenD, tokenD) ) return false;
      }
    }
    return true;
  }

  static includeToken(tokenD, { blockingCfg = {}, subjectTokenD, tokensToExclude = NULL_SET }) {
    if ( subjectTokenD && subjectTokenD.document ) subjectTokenD = subjectTokenD.document;
    if ( tokenD === subjectTokenD || tokensToExclude.has(tokenD) ) return false;
    return this.tokenBlocks(tokenD, subjectTokenD, blockingCfg);
  }



}

/**
 * Geometry that is specific to all tokens.
 */
export class TokenSubGeometry extends mix(PlaceableGeometry).with(TokenDocumentCalculationsMixin) {
  static UPDATE_KEY_MAP = new Map([
    ["x", "position"],
    ["y", "position"],
    ["elevation", "position"],
    ["refreshElevation", "position"],
    ["refreshPosition", "position"],

    ["shape", "shape"],
    ["refreshShape", "shape"],

    ["width", "scale"],
    ["height", "scale"],
    ["refreshSize", "scale"],
  ]);

  /** @type {enum<string:number>} */
  static SHAPE_TYPES = {
    CUBE: 0, 					// Square grid
    HEXAGONAL: 1, 		// Hex grid; extruded hex in 3d; varies by token size
    ELLIPSE: 2,				// Extruded ellipse
    SPHERICAL: 3,
    ELLIPSOID: 4,
  };

  /**
   * Determine the shape type for a given token
   * @param {TokenDocument} [tokenD]      Optional token document; used for gridless to choose ellipse or cube.
   * @returns {SHAPE_TYPES}
   */
  static shapeTypeForToken(tokenD) {
    const TYPES = this.SHAPE_TYPES;
    if ( CONFIG[GEOMETRY_LIB_ID].CONFIG.useTokenEllipsoid ) return TYPES.ELLIPSOID;
    if ( CONFIG[GEOMETRY_LIB_ID].CONFIG.useTokenSphere ) return TYPES.SPHERICAL;

    const GRID = CONST.GRID_TYPES;
    switch ( canvas.grid.type ) {
      case GRID.SQUARE: return TYPES.CUBE;
      case GRID.GRIDLESS: {
        const shape = tokenD?.shape;
        if ( shape === CONST.TOKEN_SHAPES.ELLIPSE_1
          || shape === CONST.TOKEN_SHAPES.ELLIPSE_2 ) return TYPES.ELLIPSE;
        else return TYPES.CUBE;
      }
      default: return TYPES.HEXAGONAL;
    }
  }

  static primitiveClassForToken(tokenD) {
    const TYPES = this.SHAPE_TYPES;
    const type = this.shapeTypeForToken(tokenD);
    switch ( type ) {
      case TYPES.ELLIPSOID:
      case TYPES.SPHERICAL: return SpherePrimitive;
      case TYPES.CUBE: return CubePrimitive;
      case TYPES.ELLIPSE: return CylinderPrimitive;
      case TYPES.HEXAGONAL: {
        // Hexagonal shape is cached, so can call it here and throw away the result.
        // Use the basic hex shape if hexagonal shape fails.
        return (!this.useSimpleHexagon(tokenD) && this.hexagonalShape(tokenD))
          ? ExtrudedPolygonPrimitive : HexagonCylinderPrimitive;
      }
    }
  }

  /** @type {boolean} */
  static useSimpleHexagon(tokenD) { return tokenD.width <= 1 && tokenD.width === tokenD.height; }

  /** @type {DeepReadonly<TokenHexagonalShapeData>|null} */
  static hexagonalShape(tokenD) {
    return getHexagonalShape(tokenD.width, tokenD.height, tokenD.shape, canvas.scene.grid.columns ?? false);
  }

  get useSimpleHexagon() { return this.constructor.useSimpleHexagon(this.placeableDocument); }

  get shape() { return this.shapes[0]; } // Tokens currently always only using a single shape.

  // Creates the full shape, unconstrained.
  createShapes() {
    // TODO: Don't destroy unless the shape type has changed. Must account for changes in hex shapes.
    this.shapes.forEach(shape => shape.destroy());
    this.shapes.length = 0;

    // Larger hexagons are not well-defined.
    // TODO: Determine the variations on the larger shapes and switch to instanced geometry.
    const TYPES = this.constructor.SHAPE_TYPES;
    const tokenD = this.placeableDocument;
    const type = this.constructor.shapeTypeForToken(tokenD);
    const primitiveCl = this.constructor.primitiveClassForToken(tokenD)
    let shape;
    if ( type === TYPES.HEXAGONAL && primitiveCl.TYPE === ExtrudedPolygonPrimitive.TYPE ) {
      // We know from primitiveClassForToken that hex shape returns a valid shape, so don't repeat check here.
      const res = this.constructor.hexagonalShape(tokenD);
      const poly2d = new PIXI.Polygon(res.points);
      const elevs = this.elevationZ;

      // Fit to -0.5..0.5. Use the bounds center, which is what tokenCenter refers to.
      poly = poly.translate(-(b.x + (b.width / 2)), -(b.y + (b.height / 2)));
      poly = poly.scale(1 / b.width, 1 / b.height);
      if ( !poly.isPositive ) poly.reverseOrientation();

      shape = ExtrudedPolygonPrimitive.fromPrototypePolygon(this.placeableId, poly); // z from -0.5 to 0.5
    }
    shape ??= new primitiveCl(this.placeableId);
    this.shapes.push(shape);
    this._builtKey = this._shapeKey();
  }

  // ----- NOTE: Update ----- //

  _update() {
    if ( this.activeUpdates.has("shape") || this.activeUpdates.has("scale") ) this.shapeUpdated();

    // No changes required if level is updated.
    // No changes required if token rotates.

    if ( this.activeUpdates.has("position") ) this._updateShapePosition();

    if ( this.activeUpdates.has("scale") ) this._updateShapeScale();
    super._update();
  }

  _updateShapePosition() {
    if ( !this.shape ) return;
    const ctr = this.constructor.tokenCenter(this.placeableDocument);
    this.shape.setPosition(ctr);
  }

  _updateShapeScale() {
    if ( !this.shape ) return;
    const dims = this.constructor.tokenDimensions(this.placeableDocument);
    this.shape.setScale(dims);
  }

  _updateTransforms() {
    if ( !this.shape ) return;
    this._updateShapePosition();
    this._updateShapeScale();
  }

  _shapeKey() {
    const tokenD = this.placeableDocument;
    const cl = this.constructor.primitiveClassForToken(tokenD);
    if ( cl !== ExtrudedPolygonPrimitive ) return cl.TYPE;
    return `${cl.TYPE}_${tokenD.width}_${tokenD.height}_${tokenD.shape}_${canvas.scene.grid.columns}`;
  }

  shapeUpdated() {
    // Every large hex uses the same primitive class,so compare what the shape was built from
    // to determine whether it should be updated.
    if ( this.shape && this._shapeKey() === this._builtKey ) return;
    this.initialize();
  }
}

/**
 * Helper function to create shapes. Must be called using .call.
 * @param {string} [shapeFn="tokenBorder"]
 */
function createShape(shapeFn = "tokenBorder") {
  this.shapes.forEach(shape => shape.destroy());
  this.shapes.length = 0;
  const poly = this.token[shapeFn].toPolygon();
  const shape = ExtrudedPolygonPrimitive.fromPolygon(
    `${this.placeableId}`,
    poly,
    { ...this.elevationZ,
      dims: this.constructor.tokenDimensions(this.placeableDocument),
      center: this.constructor.tokenCenter(this.placeableDocument),
    }
  );
  this.shapes.push(shape);
}

export class TokenFullGeometry extends TokenSubGeometry {

  /** @type {string} */
  get placeableId() { return `${super.placeableId}_full`; }
}

class TokenBorderGeometry extends TokenSubGeometry {
  static BORDER; // Token property holding the 2d border.

  _builtBorder;

  get border() { return this.token?.[this.constructor.BORDER]; }

  _borderKey(border) {
    if ( !border ) return "none";
    const { topZ, bottomZ } = this.elevationZ;
    return `${topZ},${bottomZ},${border.toPolygon().points.join(",")}`;
  }

  createShapes() {
    this.shapes.forEach(shape => shape.destroy());
    this.shapes.length = 0;
    const border = this.border;
    this._builtBorder = this._borderKey(border);
    if ( !border ) return; // E.g., the token is unlit.

    const poly = border.toPolygon().clone(); // Don't reverse a cached border.
    if ( !poly.isPositive ) poly.reverseOrientation();

    // No center or dims: faces stay in canvas coordinates.
    this.shapes.push(ExtrudedPolygonPrimitive.fromPolygon(this.placeableId, poly, { ...this.elevationZ }));
  }
}

/**
 * Geometry for the constrained token shape, considering walls.
 * Does not currently consider bottom/top elevation obstacles as constraining.
 */
export class TokenConstrainedGeometry extends TokenBorderGeometry {

  static BORDER = "constrainedTokenBorder";

  /**
   * Create an id used for the model matrix tracking.
   * @type {string}
   */
  get placeableId() { return `${super.placeableId}_constrained`; }

  _update() {
    // If the token is constrained, redraw.
    // If the token is not constrained, ignore.
    if ( this.isConstrained ) {
      this.shapeUpdated();
      super._update();
    }
  }

  createShapes() {
    this.shapes.forEach(shape => shape.destroy());
    this.shapes.length = 0;
    // If unconstrained, ignore.
    if ( this.isConstrained ) createShape.call(this, "constrainedTokenBorder");
  }
}

export class TokenLitGeometry extends TokenBorderGeometry {

  static BORDER = "litTokenBorder";

  get isLit() { return Boolean(this.token.litTokenBorder); }

  /**
   * Create an id used for the model matrix tracking.
   * @type {string}
   */
  get placeableId() { return `${super.placeableId}_lit`; }

  _update() {
    // If the token is constrained, redraw.
    // If the token is not constrained, ignore.
    if ( this.isConstrainedLit ) {
      this.shapeUpdated();
      super._update();
    }
  }

  createShapes() {
    this.shapes.forEach(shape => shape.destroy());
    this.shapes.length = 0;
    // If unconstrained, ignore.
    if ( this.isConstrainedLit ) createShape.call(this, "litTokenBorder");
  }
}

export class TokenBrightGeometry extends TokenBorderGeometry {

  static BORDER = "brightLitTokenBorder";

  get isBrightLit() { return Boolean(this.token.brightLitTokenBorder); }

  /**
   * Create an id used for the model matrix tracking.
   * @type {string}
   */
  get placeableId() { return `${super.placeableId}_bright`; }

  _update() {
    // If the token is constrained, redraw.
    // If the token is not constrained, ignore.
    if ( this.isConstrainedBrightLit ) {
      this.shapeUpdated();
      super._update();
    }
  }

  createShapes() {
    this.shapes.forEach(shape => shape.destroy());
    this.shapes.length = 0;
    // If unconstrained, ignore.
    if ( this.isConstrainedBrightLit ) createShape.call(this, "brightLitTokenBorder");
  }
}

/**
 * Handler to hold different versions of token geometry for a given token.
 * - full
 * - constrained
 * - lit
 * - bright
 */
export class TokenGeometry extends mix(Object).with(GeometrySubclassMixin, TokenDocumentCalculationsMixin) {

  static SUBCLASSES = {
    full: TokenFullGeometry,
    constrained: TokenConstrainedGeometry,
    lit: TokenLitGeometry,
    bright: TokenBrightGeometry,
  };

  calculateAABB() {
    super.calculateAABB();
    AABB3d.fromTokenDocument(this.placeableDocument, this.aabb);
  }

  _current(key) {
    const geom = this._getSubclass(key);
    geom.refresh();
    return geom;
  }

  /** @type {TokenSubGeometry} */
  get boundarySubtype() { return this.full; }

  get calculated() { return this.isConstrained ? this.constrained : this.full; }

  get constrained() { return this.isConstrained ? this._current("constrained") : this.full; }

  get lit() { return this.isConstrainedLit ? this._current("lit") : this.full; }

  get bright() { return this.isConstrainedBrightLit ? this._current("bright") : this.full; }

  refresh() {
    if ( this._borderKey(this.border) === this._builtBorder ) return false;
    this.initialize();
    return true;
  }

  _update() { this.refresh(); }

  _updateTransforms() { this.refresh(); } // Never move or scale a border shape.
}
