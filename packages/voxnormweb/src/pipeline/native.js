// The subject's own anatomy after a raw run (issue #29): the z-maps leave UKB space back to the
// subject's T1, through the inverse of the registration that brought the maps there.
//
//   view    the T1 rigidly turned into UKB orientation (its shape and size kept), and the z-maps
//           (and the CSF probability, which the viewer can hide them by) on a 2 mm grid of the
//           same extent, for display; plus, on the T1's grid, the UKB voxel each display voxel
//           maps to, so the readout gives the true z, not an interpolated one.
//   native  the z-maps at 2 mm on the T1's own orientation and extent, for download: they open over
//           the processed T1 (and the input T1) in any viewer, with no transform.
//
// Transforms are greedy's RAS matrix text: `affine` maps UKB points to T1 points (fixed UKB,
// moving T1), and `warpInverse` is the inverse displacement field on the UKB grid, so a T1 point y
// goes to UKB as warpInverse(affine⁻¹(y)) (greedy's `-r affine,-1 inverse_warp`).
import { centerOfMass, readVolume, spacing, toWorld, voxelCount, withData, writeNifti } from "./volume.js";

/** Margin (mm) around the brain on the view's grid. */
const VIEW_MARGIN_MM = 10;
/** The z-maps' resolution (mm): the UKB grid's, kept in both outputs. */
const ZMAP_MM = 2;
/** The z-maps' interpolation, as a05's forward step. */
const ZMAP_INTERPOLATION = "BSPLINE 4";

const f32 = (volume) => writeNifti(volume);

/** A 4×4 matrix from greedy's matrix text. */
export function parseMatrix(text) {
  const values = text.trim().split(/\s+/).map(Number);
  if (values.length !== 16 || !values.every(Number.isFinite)) throw new Error("A transform is not a 4×4 matrix.");
  return [0, 1, 2, 3].map((r) => values.slice(4 * r, 4 * r + 4));
}

/** greedy's matrix text for a 4×4 matrix. */
export function matrixText(matrix) {
  return `${matrix.map((row) => row.join(" ")).join("\n")}\n`;
}

const transpose3 = (m) => [0, 1, 2].map((r) => [0, 1, 2].map((c) => m[c][r]));
const multiply3 = (a, b) => [0, 1, 2].map((r) => [0, 1, 2].map((c) => a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c]));
const apply3 = (m, v) => [0, 1, 2].map((r) => m[r][0] * v[0] + m[r][1] * v[1] + m[r][2] * v[2]);
const linear = (matrix) => [0, 1, 2].map((r) => matrix[r].slice(0, 3));

function inverse3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!(Math.abs(det) > 1e-12)) throw new Error("A transform's linear part is singular.");
  return [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

/**
 * The rotation of a 3×3 matrix's polar decomposition (M = R·S, S symmetric positive definite):
 * the rotation closest to M. Newton's iteration R ← (R + R⁻ᵀ)/2, which converges quadratically
 * for a non-singular M. Throws for a reflection (determinant ≤ 0), which no registration gives.
 */
export function polarRotation(m) {
  let r = m.map((row) => [...row]);
  if (!(determinant(r) > 0)) throw new Error("The affine flips or flattens the image: it has no rotation part.");
  for (let k = 0; k < 100; k++) {
    const inverseT = transpose3(inverse3(r));
    const next = r.map((row, i) => row.map((v, j) => (v + inverseT[i][j]) / 2));
    const change = Math.max(...next.flat().map((v, i) => Math.abs(v - r.flat()[i])));
    r = next;
    if (change < 1e-15) break;
  }
  return r;
}

const determinant = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

/**
 * The rigid view transform: points of the view (UKB orientation) → T1 points. Its rotation is the
 * polar rotation of the UKB → T1 affine's linear part (scale and shear dropped); its translation
 * puts `centre` (a T1 point, the brain mask's centre) where the full affine puts it, since the
 * affine scales about the origin and keeping its translation would move the brain.
 */
export function rigidFromAffine(affine, centre) {
  const rotation = polarRotation(linear(affine));
  const atUkb = apply3(inverse3(linear(affine)), centre.map((v, a) => v - affine[a][3]));
  const moved = apply3(rotation, atUkb);
  return [...rotation.map((row, r) => [...row, centre[r] - moved[r]]), [0, 0, 0, 1]];
}

/** The inverse of a rigid (or any) 4×4 affine. */
function inverse4(matrix) {
  const inv = inverse3(linear(matrix));
  const t = apply3(inv, matrix.slice(0, 3).map((row) => row[3]));
  return [...inv.map((row, r) => [...row, -t[r]]), [0, 0, 0, 1]];
}

/** Unit direction of each voxel axis of an affine (its columns, normalised). */
function directions(affine) {
  const step = spacing(affine);
  return [0, 1, 2].map((r) => [0, 1, 2].map((c) => affine[r][c] / step[c]));
}

/** An empty volume (one frame of zeros) on a grid. */
const empty = ({ dims, affine }) => ({ dims, affine, frames: 1, data: new Float32Array(dims[0] * dims[1] * dims[2]) });

/**
 * The T1's grid at `mm` voxels: its orientation and origin, the voxel count rounded to keep its
 * extent (ANTs ResampleImage, as a02 takes the T1 to 2 mm).
 */
export function gridAtSpacing(t1, mm) {
  const step = spacing(t1.affine);
  return {
    dims: t1.dims.map((n, a) => Math.max(1, Math.floor((n * step[a]) / mm + 0.5))),
    affine: t1.affine.map((row, r) => (r < 3 ? row.map((v, c) => (c < 3 ? (v / step[c]) * mm : v)) : [...row])),
  };
}

/**
 * The view's grids: UKB's orientation (from `ukb`'s affine), at the T1's own voxel size (`t1`)
 * and at 2 mm, both covering the brain (`t1Mask`) as the rigid transform `rigid` (view → T1)
 * places it, with a margin. The two grids share their first voxel's centre and their extent.
 */
export function viewGrids(t1Mask, rigid, ukb) {
  const toView = inverse4(rigid);
  const frame = directions(ukb.affine);
  const toFrame = transpose3(frame); // the directions are orthonormal
  // The brain's bounding box in T1 voxels, its corners in view-frame coordinates.
  const [nx, ny] = t1Mask.dims;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < voxelCount(t1Mask); v++) {
    if (!(t1Mask.data[v] > 0.5)) continue;
    const p = [v % nx, Math.floor(v / nx) % ny, Math.floor(v / (nx * ny))];
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], p[a]);
      hi[a] = Math.max(hi[a], p[a]);
    }
  }
  if (!(lo[0] <= hi[0])) throw new Error("The T1 brain mask is empty.");
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < 8; c++) {
    const corner = [0, 1, 2].map((a) => ((c >> a) & 1 ? hi[a] + 0.5 : lo[a] - 0.5));
    const view = toWorld(toView, toWorld(t1Mask.affine, corner));
    const q = apply3(toFrame, view);
    for (let a = 0; a < 3; a++) {
      low[a] = Math.min(low[a], q[a] - VIEW_MARGIN_MM);
      high[a] = Math.max(high[a], q[a] + VIEW_MARGIN_MM);
    }
  }
  const origin = apply3(frame, low);
  const grid = (step) => {
    const dims = [0, 1, 2].map((a) => Math.ceil((high[a] - low[a]) / step[a]) + 1);
    const affine = [...[0, 1, 2].map((r) => [...[0, 1, 2].map((c) => frame[r][c] * step[c]), origin[r]]), [0, 0, 0, 1]];
    return { dims, affine };
  };
  return { t1: grid(spacing(t1Mask.affine)), zmap: grid([ZMAP_MM, ZMAP_MM, ZMAP_MM]) };
}

/** A greedy reslice through `chain` ([matrix text, invert] or warp bytes, in greedy's -r order). */
function reslice(greedy, grid, moving, chain, interpolation) {
  const transforms = new greedy.ResliceChain();
  try {
    for (const step of chain) {
      if (step instanceof Uint8Array) transforms.add_warp(step, false);
      else transforms.add_affine(step[0], step[1]);
    }
    return transforms.reslice(f32(empty(grid)), moving, interpolation, 0);
  } finally {
    transforms.free?.();
  }
}

/**
 * One z-map through `chain` onto `grid`: B-spline, then zero outside the scored region (z ≠ 0,
 * resampled with nearest neighbour), which removes the B-spline's overshoot at its edge.
 */
async function zmapOnto(greedy, grid, zmap, chain) {
  const scored = withData(zmap, Float32Array.from(zmap.data, (v) => (v !== 0 && Number.isFinite(v) ? 1 : 0)));
  const values = await readVolume(reslice(greedy, grid, f32(zmap), chain, ZMAP_INTERPOLATION));
  const inside = await readVolume(reslice(greedy, grid, f32(scored), chain, "NN"));
  return withData(values, Float32Array.from(values.data, (v, i) => (inside.data[i] > 0.5 ? v : 0)));
}

/**
 * The view and the native-space downloads of a raw run's z-maps (issue #29).
 * @param t1 the processed (normalised) T1, on its own grid
 * @param t1Mask its brain mask
 * @param affine UKB → T1 matrix text; warpInverse the inverse displacement field on the UKB grid (bytes)
 * @param ukb a volume on the UKB 2 mm grid, the z-maps' grid (its voxels are not read)
 * @param zmaps marker → z-map volume on the UKB grid (0 where not scored)
 * @param csf optional: the subject's CSF probability on the UKB grid, for the view (issue #33)
 * @param clamped optional: marker → a volume on the UKB grid, 1 where that marker's CSF or WM
 *   probability was clamped and 0 elsewhere, for the view (issue #39)
 * @param greedy the greedy-rs module
 * @returns { rigid (view → T1 text), view: { t1, ukbVoxel, zmaps, csf?, clamped? }, native: { zmaps } }:
 *   ukbVoxel holds, on view.t1's grid, 1 + the flat index of the UKB voxel each voxel maps to (0
 *   outside); csf, given `csf`, is that probability on the z-maps' view grid (linear), or
 *   csfError says why it could not be made; clamped, given `clamped`, is each marker's mask on
 *   that grid (linear, so the share of clamped UKB voxels in each view voxel), or clampedError
 *   says why it could not be made
 */
export async function nativeOutputs({ t1, t1Mask, affine, warpInverse, ukb, zmaps, csf, clamped, greedy }) {
  const rigidMatrix = rigidFromAffine(parseMatrix(affine), centerOfMass(t1Mask));
  const rigid = matrixText(rigidMatrix);
  const grids = viewGrids(t1Mask, rigidMatrix, ukb);
  const toUkb = [[affine, true], warpInverse];
  const viewToUkb = [[rigid, false], ...toUkb];
  const t1Bytes = f32(t1);
  // B-spline for a sharp T1; the overshoot below 0 is clipped (t1_norm runs from 0 to 100).
  const viewT1 = await readVolume(reslice(greedy, grids.t1, t1Bytes, [[rigid, false]], "BSPLINE 3"));
  const clipped = withData(viewT1, Float32Array.from(viewT1.data, (v) => Math.min(100, Math.max(0, v))));
  const index = withData(ukb, Float32Array.from({ length: voxelCount(ukb) }, (_, i) => i + 1));
  const ukbVoxel = await readVolume(reslice(greedy, grids.t1, f32(index), viewToUkb, "NN"));
  const nativeGrid = gridAtSpacing(t1, ZMAP_MM);
  const view = {};
  const native = {};
  for (const [marker, zmap] of Object.entries(zmaps)) {
    view[marker] = await zmapOnto(greedy, grids.zmap, zmap, viewToUkb);
    native[marker] = await zmapOnto(greedy, nativeGrid, zmap, toUkb);
  }
  // Display only: a CSF map that fails to reslice must not cost the z-maps.
  let viewCsf = {};
  if (csf) {
    try {
      viewCsf = { csf: await readVolume(reslice(greedy, grids.zmap, f32(csf), viewToUkb, "LINEAR")) };
    } catch (error) {
      viewCsf = { csfError: error?.message ?? String(error) };
    }
  }
  // Display only too, resampled as the CSF is.
  let viewClamped = {};
  if (clamped) {
    try {
      const resliced = {};
      for (const [marker, mask] of Object.entries(clamped)) resliced[marker] = await readVolume(reslice(greedy, grids.zmap, f32(mask), viewToUkb, "LINEAR"));
      viewClamped = { clamped: resliced };
    } catch (error) {
      viewClamped = { clampedError: error?.message ?? String(error) };
    }
  }
  return { rigid, view: { t1: clipped, ukbVoxel, zmaps: view, ...viewCsf, ...viewClamped }, native: { zmaps: native } };
}
