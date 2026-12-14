// ComBat harmonization before scoring (issue #41): VoxNorm's step 3 in apply
// mode (`voxnorm combat --mode apply`, src/combat/c01_apply_combat.py). A
// site's model, fit with `voxnorm combat --mode fit`, is one <marker>.npz per
// marker. Applying it needs no controls: each scan's correction depends only
// on its own age, sex and batch.
//
//   stand_mean  = grand_mean + covars @ beta_bio      covars: the prior's bio_names (age, sex)
//   R           = (Y - stand_mean) / sigma
//   Y_corrected = (R - gamma*[batch]) / delta*[batch] * sigma + stand_mean
//
// The model's columns are step 2's matrix columns, which follow the same voxel
// index as the store (templates/UKB/mask_2mm_voxel_index.parquet, in both
// m03_build_matrices.py and nmzarr convert.py): model voxel v is store voxel v.
import { unzipSync } from "fflate";
import { sexLevel } from "../model.js";

/** The ComBat model format this reader takes (c01_apply_combat.py MODEL_FORMAT). */
export const COMBAT_FORMAT = 1;

/** The arrays the correction reads; the QC arrays (all_cls, batch_cls, eb_params) are never inflated. */
const ARRAYS = ["meta", "batches", "gamma_star", "delta_star", "valid_voxels", "grand_mean", "beta_bio", "sigma"];

/** The scan's batch is not one the marker's ComBat model was fit on: VoxNorm leaves the scan out of that marker. */
export class CombatBatchError extends Error {
  constructor(message) {
    super(message);
    this.name = "CombatBatchError";
  }
}

const MAGIC = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59]; // \x93NUMPY

/**
 * One .npy array (NumPy format 1.0 to 3.0): float64 ("<f8") as a
 * Float64Array, bool ("|b1") as a Uint8Array, fixed-width unicode ("<Un") as
 * strings. Fortran-order 2-D arrays are returned in C order. Little-endian
 * hosts only, as every browser is.
 */
export function readNpy(bytes, name = "array") {
  if (bytes.length < 10 || MAGIC.some((b, i) => bytes[i] !== b)) throw new Error(`${name}: not a .npy array`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = bytes[6];
  if (major < 1 || major > 3) throw new Error(`${name}: .npy format ${major} is not supported`);
  const [length, start] = major === 1 ? [view.getUint16(8, true), 10] : [view.getUint32(8, true), 12];
  const header = new TextDecoder(major === 3 ? "utf-8" : "latin1").decode(bytes.subarray(start, start + length));
  const descr = /'descr':\s*'([^']*)'/.exec(header)?.[1];
  const fortran = /'fortran_order':\s*(True|False)/.exec(header)?.[1];
  const shapeText = /'shape':\s*\(([^)]*)\)/.exec(header)?.[1];
  if (descr === undefined || fortran === undefined || shapeText === undefined) throw new Error(`${name}: unreadable .npy header`);
  const shape = shapeText.split(",").map((s) => s.trim()).filter(Boolean).map(Number);
  const count = shape.reduce((a, b) => a * b, 1);
  const body = bytes.subarray(start + length);
  const take = (itemSize) => {
    if (body.length < count * itemSize) throw new Error(`${name}: truncated (${body.length} bytes for ${count} values of ${itemSize})`);
    return body.slice(0, count * itemSize); // a copy: aligned, and free of the archive
  };
  let data;
  const unicode = /^<U(\d+)$/.exec(descr);
  if (descr === "<f8") data = new Float64Array(take(8).buffer);
  else if (descr === "|b1") data = take(1);
  else if (unicode) {
    const width = Number(unicode[1]);
    const chars = new Uint32Array(take(4 * width).buffer);
    data = Array.from({ length: count }, (_, i) => {
      let text = "";
      for (let c = i * width; c < (i + 1) * width && chars[c] !== 0; c++) text += String.fromCodePoint(chars[c]);
      return text;
    });
  } else throw new Error(`${name}: dtype ${descr} is not supported`);
  if (fortran === "True" && shape.length > 1) {
    if (shape.length > 2) throw new Error(`${name}: Fortran-order arrays of more than 2 dimensions are not supported`);
    const [rows, cols] = shape;
    const c = new data.constructor(count);
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) c[i * cols + j] = data[j * rows + i];
    data = c;
  }
  return { dtype: descr, shape, data };
}

/**
 * The named arrays of an .npz archive (np.savez or np.savez_compressed);
 * throws when one is missing. Inflated on the calling thread: fflate's
 * worker-based unzip fails on entries this large ("u8 is not defined"), and
 * a model is read once, when chosen (about 0.2 s per marker for UK Biobank).
 */
export function readNpz(bytes, names, label = "archive") {
  const wanted = new Set(names.map((n) => `${n}.npy`));
  let files;
  try {
    files = unzipSync(bytes, { filter: (file) => wanted.has(file.name) });
  } catch (error) {
    throw new Error(`${label}: not a readable .npz archive (${error.message})`, { cause: error });
  }
  const missing = names.filter((n) => !files[`${n}.npy`]);
  if (missing.length) throw new Error(`${label}: no ${missing.join(", ")} array${missing.length > 1 ? "s" : ""}`);
  return Object.fromEntries(names.map((n) => [n, readNpy(files[`${n}.npy`], `${label}/${n}`)]));
}

/** The prior's biological covariates the correction can supply. */
const BIO = { age: (covariates) => covariates.age, sex: (covariates) => Number(sexLevel(covariates.sex)) };

/**
 * One marker's ComBat model from its <marker>.npz bytes, checked as
 * VoxNorm's load_model checks it (format, marker) and for shapes that agree.
 */
export async function loadCombatModel(bytes, { marker, label = `${marker}.npz` }) {
  const a = readNpz(bytes, ARRAYS, label);
  let meta;
  try {
    meta = JSON.parse(a.meta.data[0]);
  } catch {
    throw new Error(`${label}: its meta is not JSON; is it a ComBat model from voxnorm combat --mode fit?`);
  }
  if (meta.format !== COMBAT_FORMAT) throw new Error(`${label} is ComBat model format ${meta.format}; VoxNormWeb reads format ${COMBAT_FORMAT}. Fit it again with voxnorm combat --mode fit.`);
  if (meta.marker !== marker) throw new Error(`${label} is the ComBat model for ${meta.marker}, not ${marker}`);
  const bioNames = [...(meta.bio_names ?? [])];
  const unknown = bioNames.filter((n) => !BIO[n.toLowerCase()]);
  if (unknown.length) throw new Error(`${label}: the prior's covariates are ${JSON.stringify(bioNames)}; only age and sex can be supplied`);
  const nVox = a.grand_mean.data.length;
  const batches = a.batches.data;
  const expect = (key, shape) => {
    if (a[key].shape.length !== shape.length || a[key].shape.some((n, i) => n !== shape[i])) {
      throw new Error(`${label}: ${key} has shape (${a[key].shape.join(", ")}), expected (${shape.join(", ")})`);
    }
  };
  expect("grand_mean", [nVox]);
  expect("sigma", [nVox]);
  expect("valid_voxels", [nVox]);
  expect("beta_bio", [bioNames.length, nVox]);
  expect("gamma_star", [batches.length, nVox]);
  expect("delta_star", [batches.length, nVox]);
  if (!batches.length) throw new Error(`${label}: the model has no batches`);
  return {
    marker,
    label,
    meta,
    batches,
    bioNames,
    nVox,
    gammaStar: a.gamma_star.data,
    deltaStar: a.delta_star.data,
    valid: a.valid_voxels.data,
    grandMean: a.grand_mean.data,
    betaBio: a.beta_bio.data,
    sigma: a.sigma.data,
  };
}

/** The scan's covariates in the prior's bio_names order (compute_covars): age in years, sex 0 female, 1 male. */
export function combatCovariates(bioNames, covariates) {
  return Float64Array.from(bioNames, (name) => BIO[name.toLowerCase()](covariates));
}

/**
 * One scan's map, in store voxel order, harmonized with its marker's model
 * (apply_correction for one row): a new array, the input is not changed.
 * Voxels the model leaves out (valid_voxels), and missing values (0 or not a
 * number, as the kernel reads them), keep their value; a NaN gamma* or delta*
 * counts as 0 or 1. Corrected values are rounded to float32, as VoxNorm
 * writes its harmonized matrix. Throws CombatBatchError when the model was not
 * fit on `batch`.
 *
 * About 2 ms for the UK Biobank grid: left on the calling thread, since a
 * worker would cost more in copies than it saves.
 */
export function harmonize(model, y, { batch, covariates }) {
  const b = model.batches.indexOf(batch);
  if (b < 0) throw new CombatBatchError(`${model.marker}: the ComBat model was fit on batch${model.batches.length > 1 ? "es" : ""} ${model.batches.join(", ")}, not ${batch}`);
  const n = model.nVox;
  if (y.length !== n) throw new Error(`${model.label} covers ${n} voxels, the model store ${y.length}: the model and the store do not match`);
  const cov = combatCovariates(model.bioNames, covariates);
  const { valid, grandMean, betaBio, sigma, gammaStar, deltaStar } = model;
  const out = Float64Array.from(y);
  let corrected = 0;
  for (let v = 0; v < n; v++) {
    const value = y[v];
    if (!valid[v] || value === 0 || !Number.isFinite(value)) continue;
    let dot = 0;
    for (let k = 0; k < cov.length; k++) dot += cov[k] * betaBio[k * n + v];
    const stand = grandMean[v] + dot;
    const s = sigma[v];
    const g = gammaStar[b * n + v];
    const d = deltaStar[b * n + v];
    out[v] = Math.fround((((value - stand) / s) - (Number.isNaN(g) ? 0 : g)) / (Number.isNaN(d) ? 1 : d) * s + stand);
    // A zero sigma or delta* gives NaN or Infinity: the kernel drops that voxel as missing, so it is not corrected.
    if (Number.isFinite(out[v])) corrected++;
  }
  return { y: out, corrected };
}
