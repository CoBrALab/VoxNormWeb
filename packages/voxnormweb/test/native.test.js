// The native view of a raw run (src/pipeline/native.js): the rigid part of the UKB → T1 affine,
// the view's grids, and, with the vendored greedy-rs, where a z-map lands in the T1 and the view.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { gridAtSpacing, matrixText, nativeOutputs, parseMatrix, polarRotation, rigidFromAffine, viewGrids } from "../src/pipeline/native.js";
import { centerOfMass, toWorld, writeNifti } from "../src/pipeline/volume.js";

const GREEDY = new URL("../../../vendor/webapps/packages/greedy/src/single.js", import.meta.url);

const rotationZ = (degrees) => {
  const a = (degrees * Math.PI) / 180;
  return [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];
};
const rotationX = (degrees) => {
  const a = (degrees * Math.PI) / 180;
  return [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
};
const mul = (a, b) => a.map((row) => [0, 1, 2].map((c) => row[0] * b[0][c] + row[1] * b[1][c] + row[2] * b[2][c]));
const close = (actual, expected, tolerance, message) => {
  for (const [i, v] of actual.flat().entries()) assert.ok(Math.abs(v - expected.flat()[i]) <= tolerance, `${message}: ${actual.flat()} vs ${expected.flat()}`);
};
/** A 4×4 affine from a 3×3 linear part and a translation. */
const affine4 = (m, t) => [...m.map((row, r) => [...row, t[r]]), [0, 0, 0, 1]];
const apply4 = (m, p) => toWorld(m, p);
const inverse4 = (m) => {
  // For the tests' affines only: Gauss-Jordan on the 4×4.
  const a = m.map((row, r) => [...row, ...[0, 1, 2, 3].map((c) => (c === r ? 1 : 0))]);
  for (let c = 0; c < 4; c++) {
    const p = a.findIndex((row, r) => r >= c && Math.abs(row[c]) > 1e-12);
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c];
    a[c] = a[c].map((v) => v / d);
    for (let r = 0; r < 4; r++) if (r !== c) a[r] = a[r].map((v, k) => v - a[r][c] * a[c][k]);
  }
  return a.map((row) => row.slice(4));
};

test("polarRotation gives back the rotation of R·S, and refuses a reflection", () => {
  const rotation = mul(rotationZ(20), rotationX(-12));
  const stretch = [[1.1, 0.05, 0], [0.05, 0.93, 0.02], [0, 0.02, 1.04]];
  close(polarRotation(mul(rotation, stretch)), rotation, 1e-12, "rotation");
  assert.throws(() => polarRotation([[-1, 0, 0], [0, 1, 0], [0, 0, 1]]), /flips/);
});

test("rigidFromAffine keeps the brain centre where the affine puts it", () => {
  const affine = affine4(mul(rotationZ(10), [[1.2, 0, 0], [0, 0.9, 0], [0, 0, 1.1]]), [5, -8, 20]);
  const centre = [3, 15, 40];
  const rigid = rigidFromAffine(affine, centre);
  // The rigid view → T1 maps the UKB point the affine sends to the centre back onto the centre.
  close([apply4(rigid, apply4(inverse4(affine), centre))], [centre], 1e-9, "centre");
  close([rigid[0].slice(0, 3), rigid[1].slice(0, 3), rigid[2].slice(0, 3)], rotationZ(10), 1e-12, "rotation");
  close(parseMatrix(matrixText(rigid)), rigid, 0, "text round trip");
});

test("gridAtSpacing keeps the T1's orientation, origin and extent", () => {
  const t1 = { dims: [181, 217, 181], affine: [[-1, 0, 0, 90], [0, 1, 0, -126], [0, 0, 1, -72], [0, 0, 0, 1]] };
  assert.deepEqual(gridAtSpacing(t1, 2), { dims: [91, 109, 91], affine: [[-2, 0, 0, 90], [0, 2, 0, -126], [0, 0, 2, -72], [0, 0, 0, 1]] });
});

/** A small synthetic subject: a T1 (1 mm, RAS) with a box brain, a UKB 2 mm grid (LAS), and a UKB → T1 affine. */
function subject() {
  const t1Dims = [40, 44, 36];
  const t1Affine = [[1, 0, 0, -20], [0, 1, 0, -22], [0, 0, 1, -18], [0, 0, 0, 1]];
  const n = t1Dims[0] * t1Dims[1] * t1Dims[2];
  const mask = new Float32Array(n);
  const t1Data = new Float32Array(n);
  for (let z = 0; z < t1Dims[2]; z++) for (let y = 0; y < t1Dims[1]; y++) for (let x = 0; x < t1Dims[0]; x++) {
    const i = x + t1Dims[0] * (y + t1Dims[1] * z);
    const inside = x >= 8 && x < 32 && y >= 8 && y < 36 && z >= 8 && z < 28;
    mask[i] = inside ? 1 : 0;
    t1Data[i] = inside ? 50 + x : 5;
  }
  const t1 = { dims: t1Dims, affine: t1Affine, frames: 1, data: t1Data };
  const t1Mask = { dims: t1Dims, affine: t1Affine, frames: 1, data: mask };
  const ukbDims = [30, 32, 28];
  const ukbAffine = [[-2, 0, 0, 30], [0, 2, 0, -32], [0, 0, 2, -28], [0, 0, 0, 1]];
  const ukb = { dims: ukbDims, affine: ukbAffine, frames: 1, data: new Float32Array(ukbDims[0] * ukbDims[1] * ukbDims[2]) };
  const affine = affine4(mul(rotationZ(15), [[0.9, 0, 0], [0, 0.95, 0], [0, 0, 0.92]]), [1.5, -2, 3]);
  return { t1, t1Mask, ukb, affine };
}

/** A zero displacement field on `grid` (greedy's 5-D layout): the identity warp. */
function identityWarp(grid) {
  const bytes = writeNifti({ dims: grid.dims, affine: grid.affine, frames: 3, data: new Float32Array(3 * grid.dims[0] * grid.dims[1] * grid.dims[2]) });
  const view = new DataView(bytes.buffer);
  view.setInt16(40, 5, true);
  view.setInt16(48, 1, true);
  view.setInt16(50, 3, true);
  return bytes;
}

test("viewGrids hold the whole brain in UKB orientation, the 2 mm grid on the same extent", () => {
  const { t1Mask, ukb, affine } = subject();
  const rigid = rigidFromAffine(affine, centerOfMass(t1Mask));
  const grids = viewGrids(t1Mask, rigid, ukb);
  assert.deepEqual(grids.t1.affine.map((row) => row.slice(0, 3)), [[-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]]);
  assert.deepEqual(grids.zmap.affine.map((row) => row.slice(0, 3)), [[-2, 0, 0], [0, 2, 0], [0, 0, 2], [0, 0, 0]]);
  assert.deepEqual(grids.zmap.affine.map((row) => row[3]), grids.t1.affine.map((row) => row[3]));
  // Every brain voxel, taken into the view, falls inside the view's grid.
  const toView = inverse4(rigid);
  const toVoxel = inverse4(grids.t1.affine);
  const [nx, ny] = t1Mask.dims;
  for (let v = 0; v < t1Mask.data.length; v++) {
    if (!t1Mask.data[v]) continue;
    const p = apply4(toVoxel, apply4(toView, apply4(t1Mask.affine, [v % nx, Math.floor(v / nx) % ny, Math.floor(v / (nx * ny))])));
    assert.ok(p.every((value, a) => value >= 0 && value <= grids.t1.dims[a] - 1), `brain voxel ${v} outside the view`);
  }
});

test("nativeOutputs puts a z-map's cluster where the transforms send it, with the true z in the readout", { skip: !existsSync(GREEDY) && "no vendored greedy" }, async () => {
  const { loadGreedySingleThread } = await import(GREEDY.href);
  const greedy = await loadGreedySingleThread();
  const { t1, t1Mask, ukb, affine } = subject();
  // A cluster of 3×3×3 UKB voxels (z = 2.5, centre 3) around one voxel; 0 (not scored) elsewhere.
  const [ux, uy] = ukb.dims;
  const peak = [14, 15, 13];
  const zmap = { ...ukb, data: new Float32Array(ukb.data.length) };
  for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    zmap.data[peak[0] + dx + ux * (peak[1] + dy + uy * (peak[2] + dz))] = dx || dy || dz ? 2.5 : 3;
  }
  // CSF probability 0.8 in a 7×7×7 block around the cluster, 0 elsewhere.
  const csf = { ...ukb, data: new Float32Array(ukb.data.length) };
  for (let dz = -3; dz <= 3; dz++) for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    csf.data[peak[0] + dx + ux * (peak[1] + dy + uy * (peak[2] + dz))] = 0.8;
  }
  // FA clamped (1) in the same block, 0 elsewhere.
  const clamped = { FA: { ...csf, data: csf.data.map((v) => (v > 0 ? 1 : 0)) } };
  const out = await nativeOutputs({ t1, t1Mask, affine: matrixText(affine), warpInverse: identityWarp(ukb), ukb, zmaps: { FA: zmap }, csf, clamped, greedy });
  const peakMm = apply4(affine, apply4(ukb.affine, peak)); // the cluster's centre in the T1
  const argmax = (volume) => {
    let best = 0;
    for (let i = 1; i < volume.data.length; i++) if (volume.data[i] > volume.data[best]) best = i;
    const [nx, ny] = volume.dims;
    return apply4(volume.affine, [best % nx, Math.floor(best / nx) % ny, Math.floor(best / (nx * ny))]);
  };
  // Native download: the T1's orientation at 2 mm; its peak within a voxel of the cluster's centre.
  const native = out.native.zmaps.FA;
  assert.deepEqual(native.affine, gridAtSpacing(t1, 2).affine);
  assert.ok(Math.hypot(...argmax(native).map((v, a) => v - peakMm[a])) <= 2, `native peak at ${argmax(native)}, expected ${peakMm}`);
  // View: the same point through the inverse rigid transform.
  const rigid = parseMatrix(out.rigid);
  const viewMm = apply4(inverse4(rigid), peakMm);
  assert.ok(Math.hypot(...argmax(out.view.zmaps.FA).map((v, a) => v - viewMm[a])) <= 2, `view peak at ${argmax(out.view.zmaps.FA)}, expected ${viewMm}`);
  // Nothing outside the scored region: only voxels the cluster covers are nonzero.
  const nonzero = native.data.filter((v) => v !== 0).length;
  assert.ok(nonzero > 0 && nonzero < 27 * 8 * 2, `${nonzero} nonzero native voxels`);
  assert.ok(native.data.every((v) => v === 0 || v > 1), "no B-spline tail outside the cluster");
  // The readout's lookup: the view voxel at the cluster's centre maps to the peak UKB voxel.
  const { ukbVoxel } = out.view;
  const voxel = apply4(inverse4(ukbVoxel.affine), viewMm).map(Math.round);
  const index = ukbVoxel.data[voxel[0] + ukbVoxel.dims[0] * (voxel[1] + ukbVoxel.dims[1] * voxel[2])] - 1;
  assert.equal(zmap.data[index], 3);
  assert.equal(index, peak[0] + ux * (peak[1] + uy * peak[2]));
  // The CSF probability on the z-maps' view grid: 0.8 at the cluster, 0 far from it.
  assert.deepEqual([out.view.csf.dims, out.view.csf.affine], [out.view.zmaps.FA.dims, out.view.zmaps.FA.affine]);
  const at = (volume, mm) => {
    const p = apply4(inverse4(volume.affine), mm).map(Math.round);
    return volume.data[p[0] + volume.dims[0] * (p[1] + volume.dims[1] * p[2])];
  };
  assert.ok(Math.abs(at(out.view.csf, viewMm) - 0.8) < 1e-4, `CSF ${at(out.view.csf, viewMm)} at the cluster`);
  assert.equal(Math.min(...out.view.csf.data), 0);
  // The clamped mask, resampled the same way: 1 at the cluster, 0 far from it.
  const viewClamped = out.view.clamped.FA;
  assert.deepEqual([viewClamped.dims, viewClamped.affine], [out.view.zmaps.FA.dims, out.view.zmaps.FA.affine]);
  assert.ok(Math.abs(at(viewClamped, viewMm) - 1) < 1e-4, `clamped ${at(viewClamped, viewMm)} at the cluster`);
  assert.equal(Math.min(...viewClamped.data), 0);
  // The view's T1 keeps the brain's values (50 + x) and the background is clipped at 0.
  assert.ok(Math.max(...out.view.t1.data) <= 100 && Math.min(...out.view.t1.data) >= 0);
});

test("nativeOutputs still gives the z-maps when the CSF or clamped masks are missing or cannot be resliced", { skip: !existsSync(GREEDY) && "no vendored greedy" }, async () => {
  const { loadGreedySingleThread } = await import(GREEDY.href);
  const greedy = await loadGreedySingleThread();
  const { t1, t1Mask, ukb, affine } = subject();
  const zmap = { ...ukb, data: new Float32Array(ukb.data.length).fill(1) };
  const base = { t1, t1Mask, affine: matrixText(affine), warpInverse: identityWarp(ukb), ukb, zmaps: { FA: zmap }, greedy };
  // No CSF given: no CSF view and no error.
  const without = await nativeOutputs(base);
  assert.ok(without.view.zmaps.FA && without.native.zmaps.FA);
  assert.equal(without.view.csf, undefined);
  assert.equal(without.view.csfError, undefined);
  assert.equal(without.view.clamped, undefined);
  assert.equal(without.view.clampedError, undefined);
  // A CSF that cannot be resliced (a volume with no voxel data): the z-maps, and why there is no CSF.
  const broken = { ...ukb, data: null };
  const out = await nativeOutputs({ ...base, csf: broken, clamped: { FA: broken } });
  assert.deepEqual([out.view.zmaps.FA.dims, out.native.zmaps.FA.dims], [without.view.zmaps.FA.dims, without.native.zmaps.FA.dims]);
  assert.equal(out.view.csf, undefined);
  assert.equal(typeof out.view.csfError, "string");
  assert.equal(out.view.clamped, undefined);
  assert.equal(typeof out.view.clampedError, "string");
});
