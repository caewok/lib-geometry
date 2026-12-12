/* globals
PIXI,
*/
"use strict";

import { Matrix } from "./Matrix.js";
import { Point3d } from "./3d/Point3d.js";
import { mix } from "./mixwith.js";

/**
 * Utility class that stores translation/rotation/scale matrices along with a combined model matrix.
 * Useful for modeling transforms of placeables.
 * Can use a model buffer for sharing with GPU.
 */

/**
 * Stores the rotation, translation, and scale matrices along with the model matrix.
 */
class ModelMatrix {

  /**
   * Matrix dimensions.
   * @type {number}
   */
  static DIMS = 0; // Must be defined by subclass.

  /**
   * Matrix method used to multiply matrices used by this class.
   * Allows for faster multiplication, i.e., "multiply3x3".
   * @type {string}
   */
  static multiplyName = "multiply";

  /**
   * Class used to store the matrices.
   * @type {class} Matrix|MatrixFloat32|MatrixFloat64
   */
  static matrixClass = Matrix;

  /** @type {DIRTY} */
  #dirty = false;

  get dirty() { return this.#dirty }

  set dirty(value) {
    this.#dirty ||= value;
    this.dataVersion += value;
  }

  _clearDirty() { this.#dirty = false; }

  /**
   * Increment whenever any data is written.
   * @type {number}
   */
  dataVersion = 0;

  /**
   * Initialize the matrices that make up the model.
   * @param {number} [additionalMatrices=0] Number of matrices to allocate, in addition to the base 4.
   * @returns {Matrix[]} The array of unused matrices
   */
  initialize(additionalMatrices = 0) {
    const n = 4 + additionalMatrices;
    const matrices = this.constructor.allocateMatrices(n);
    this._model = matrices.pop().identity();
    this._translation = matrices.pop().identity();
    this._rotation = matrices.pop().identity();
    this._scale = matrices.pop().identity();
    return matrices;
  }

  /**
   * Allocate n square matrices of the dimension of this model.
   * @param {number} n
   * @returns {Matrix[]}
   */
  static allocateMatrices(n) {
    const dim = this.DIMS;
    return this.matrixClass.allocateNObjects(n, { nrow: dim, ncol: dim });
  }

  /**
   * To avoid weird manipulations of the initialize method, use a create method instead.
   */
  static create() {
    const out = new this();
    out.initialize();
    return out;
  }

  /** @type {object<Matrix>} */

  // User must separately set dirty for each if changes are made. Otherwise use the getters/setters below.
  _rotation = null;

  _translation = null;

  _scale = null;

  /** @type {Point3d} */
  get rotation() { return this.constructor.extractRotationValues(this._rotation);  }

  /** @type {Point3d} */
  set rotation(angles) {
    const d3 = this.constructor.DIMS === 4;
    if ( typeof angles === "number" ) angles = { z: angles };
    this.constructor.matrixClass.rotationXYZ(angles, { d3, outMatrix: this._rotation });
    this.dirty = true;
  }

  /** @type {PIXI.Point} */
  get translation() { return this.constructor.extractTranslationValues(this._translation); }

  /** @type {PIXI.Point} */
  set translation(vector) {
    const d3 = this.constructor.DIMS === 4;
    this.constructor.matrixClass.translation(vector, { d3, outMatrix: this._translation });
    this.dirty = true;
  }

  /** @type {PIXI.Point} */
  get scale() { return this.constructor.extractScaleValues(this._scale); }

  /** @type {PIXI.Point} */
  set scale(dims) {
    if ( typeof dims === "number" ) dims = { x: dims, y: dims, z: dims };
    const d3 = this.constructor.DIMS === 4;
    this.constructor.matrixClass.scale(dims, { d3, outMatrix: this._scale });
    this.dirty = true;
  }

  /**
   * Get values without using the pool.
   * @param {PIXI.Point|Point3d} [out]    Defaults to a temporary point.
   */
  getRotation(out) { return this.constructor.extractRotationValues(this._rotation, out); }

  getTranslation(out) { return this.constructor.extractTranslationValues(this._translation, out); }

  getScale(out) { return this.constructor.extractScaleValues(this._scale, out); }


  /**
   * Extract the values on the last row for the provided translation matrix. Assumes no scaling or rotation.
   * @param {Matrix<3x3|4x4>} txMat
   * @param {PIXI.Point|Point3d} [out]
   * @returns {PIXI.Point|Point3d}
   */
  static extractTranslationValues(txMat, out) {
    if ( txMat.nrow === 3 ) {
      out ??= PIXI.Point.tmp;
      return out.set(
        txMat.getIndex(2, 0),
        txMat.getIndex(2, 1),
      )
    } else {
      out ??= Point3d.tmp;
      return out.set(
        txMat.getIndex(3, 0),
        txMat.getIndex(3, 1),
        txMat.getIndex(3, 2),
      )
    }
  }

  /**
   * Extract the angle values from the provided rotation matrix, the inverse of rotationXYZ.
   * With the row-vector convention:
   *   R = Rx * Ry * Rz, R[0][2] = sin(y).
   *   R[0][0..1] = cos(y) * (cos z, sin z).
   *   R[1][2], R[2][2] = cos(y) * (sin x, cos x).
   * @param {Matrix<3x3|4x4>} txMat
   * @param {Point3d} [out]
   * @returns {Point3d} Radians. For 3x3 matrices, only z is set.
   */
  static extractRotationValues(rotMat, out) {
    out ??= Point3d.tmp;
    if ( rotMat.nrow === 3 ) return out.set(0, 0, Math.atan2(rotMat.getIndex(0, 1), rotMat.getIndex(0, 0)));

    const sinY = Math.max(-1, Math.min(1, rotMat.getIndex(0, 2)));
    const thetaY = Math.asin(sinY);
    let thetaX;
    let thetaZ;
    if ( Math.abs(sinY) > (1 - 1e-7) ) {
      // Gimbal lock: x and z are indistinguishable (cos y = 0). Assign everything to x.
      thetaZ = 0;
      thetaX = Math.atan2(-Math.sign(sinY) * rotMat.getIndex(1, 0), rotMat.getIndex(1, 1));
    } else {
      thetaX = Math.atan2(rotMat.getIndex(1, 2), rotMat.getIndex(2, 2));
      thetaZ = Math.atan2(rotMat.getIndex(0, 1), rotMat.getIndex(0, 0));
    }
    return out.set(thetaX, thetaY, thetaZ);
  }

  /**
   * Extract the scale values from the provided rotation matrix. Assumes no translation or rotation.
   * @param {Matrix<3x3|4x4>} txMat
   * @param {PIXI.Point|Point3d} [out]
   * @returns {PIXI.Point|Point3d}
   */
  static extractScaleValues(scaleMat, out) {
    if ( scaleMat.nrow === 3 ) {
      out ??= PIXI.Point.tmp;
      return out.set(
        scaleMat.getIndex(0, 0),
        scaleMat.getIndex(1, 1),
      )
    } else {
      out ??= Point3d.tmp;
      return out.set(
        scaleMat.getIndex(0, 0),
        scaleMat.getIndex(1, 1),
        scaleMat.getIndex(2, 2),
      )
    }
  }

  /** @type {Matrix} */
  _model;

  get model() {
    if ( this.dirty ) this.update();
    return this._model;
  }

  update() {
    const M = this._model;
    const multName = this.constructor.multiplyName;

    M.identity();
    M[multName](this._scale, M);
    M[multName](this._rotation, M);
    M[multName](this._translation, M);
    this.#dirty = false;
  }

  clone(out) {
    out ??= new this.constructor();
    out.initialize();
    this._rotation.clone(out._rotation);
    this._scale.clone(out._scale);
    this._translation.clone(out._translation);
    out.dirty = true;
    return out;
  }

  print() {
    if ( this.dirty ) this.update();

    console.log("Translation");
    this._translation.print();
    console.log("Rotation");
    this._rotation.print();
    console.log("Scale");
    this._scale.print();
    console.log("Model");
    this._model.print();
  }

  destroy() {
    this._model.release();
    this._translation.release();
    this._rotation.release();
    this._scale.release();

    this._model = null;
    this._translation = null;
    this._rotation = null;
    this._scale = null;
  }
}


/**
 * NOTE: ModelAnchorMixin
 * Transform the model using a separate matrix before applying the rest.
 * Typically used to center an object before applying scale/rotation/translation.
 * Undoes that tranformation after the scale/rotation/translation happens.
 */
export const ModelAnchorMixin = superclass => {
  return class extends superclass {

    initialize(additionalMatrices = 0) {
      const matrices = super.initialize(1 + additionalMatrices);
      this._anchor = matrices.pop().identity();
      return matrices;
    }

    /** @type {Matrix} */
    _anchor = null;

    get anchor() {
      return this.constructor.extractTranslationValues(this._anchor);
    }

    set anchor(value) {
      const d3 = this.constructor.DIMS === 4;
      this.constructor.matrixClass.translation(value, { d3, outMatrix: this._anchor });
      this.dirty = true;
    }

    update() {
      // Create a translation matrix to uncenter after applying the model matrix.
      // Update the model matrix.
      super.update();

      const M = this._model;
      const multName = this.constructor.multiplyName;

      // Apply anchor prior to applying the model matrix.
      this._anchor[multName](M, M);
    }

    clone(out) {
      out = super.clone(out);
      out.anchor = this.anchor;
      return out;
    }

    print() {
      console.log("Anchor");
      this._anchor.print();
      super.print();
    }

    destroy() {
      this._anchor.release();
      this._anchor = null;
      super.destroy();
    }
  };
};

/**
 * Store the model inverse along with the model matrix.
 */
export const ModelInverseMixin = superclass => {

  return class extends superclass {
    /** @type {Matrix} */
    _inverse = null

    /** @type {number} The model dataVersion that the inverse matches. */
    #inverseVersion = -1;

    /**
     * Inverting is expensive compared to updating the model, so it is done only when requested.
     * @type {Matrix}
     */
    get modelInverse() {
      const model = this.model; // Updates the model if dirty.
      if ( this.#inverseVersion !== this.dataVersion ) {
        model.invert(this._inverse);
        this.#inverseVersion = this.dataVersion;
      }
      return this._inverse;
    }

    initialize(additionalMatrices = 0) {
      const matrices = super.initialize(1 + additionalMatrices);
      this._inverse = matrices.pop().identity();
      return matrices;
    }

    destroy() {
      this._inverse.release();
      this._inverse = null;
      super.destroy();
    }
  };
};

/**
 * Build a specific model matrix class.
 * @param {object} [opts]
 * @param {3|4} [opts.dims=4]
 * @param {boolean} [opts.inverse=false]
 * @param {boolean} [opts.anchor=false]
 * @param {typeof Matrix} [opts.matrixClass=Matrix]
 * @returns {typeof ModelMatrixAbstract}
 */
export function buildModelMatrixClass({ dims = 4, inverse = false, anchor = false, matrixClass = Matrix } = {}) {
  let multiplyName;
  switch ( dims ) {
    case 3: multiplyName = "multiply3x3"; break;
    case 4: multiplyName = "multiply4x4"; break;
    default: multiplyName = "multiply";
  }
  const dimsMixin = superclass => {
    return class extends superclass {
      static DIMS = dims;

      static matrixClass = matrixClass;

      static multiplyName = multiplyName;
    };
  };

  // Combine the mixins to a single class.
  const mixins = [dimsMixin];
  if ( anchor ) mixins.push(ModelAnchorMixin);
  if ( inverse ) mixins.push(ModelInverseMixin);
  return mix(ModelMatrix).with(...mixins);
}
