# Results

Validation results and timings, each with the date it was measured. The other pages link here instead of copying numbers, so this is the one page to update after a run. How each check works is explained in [Fidelity](explanation/fidelity.md).

All data stay on the cluster. No subject data or UK Biobank-derived data are in this page or in the repository; sessions are named by letter.

## Scoring against VoxNorm (2026-12-08)

The oracle is VoxNorm itself: `n01_blr.predict`, its store reader (`n01_store`) and, for whole brains, its `--mode apply` run.

| Check | What it compares | Tolerance | Result |
|---|---|---|---|
| `test/kernel.test.js` (committed reference) | Kernel against VoxNorm on models it fitted to simulated data: 12 voxels covering all four covariate subsets and permuted batch columns, 24 cases each, with clamped ages and tissue probabilities, probabilities with no finite log, and \|ys\| up to 12 | \|Δz\| < 10⁻⁶ | ≤ 1.1 × 10⁻¹⁴ |
| `test/kernel.test.js` (fixtures) | Kernel against VoxNorm on real-store voxels: 55 voxels and about 1,175 cases per marker, with shard edges and the worst-conditioned precision matrices | \|Δz\| < 10⁻⁶ | pass |
| `test/kernel.test.js` | Cubic B-spline basis against scipy, extrapolation included | 10⁻¹² | pass |
| `test/model-store.test.js` | Rows streamed from the real store reproduce the fixtures; levels (Scanner=cheadle, Sequence=UKB) as VoxNorm picks them | \|Δz\| < 10⁻⁶ | pass |
| `test/end-to-end.test.js` (tier 1) | Whole brain, five markers: maps in, z-maps out, against VoxNorm's `--mode apply` z-maps for the same session | relative < 10⁻⁵, same scored voxels | 0 |
| `test/cli.test.js` | The command line on a generated store, every voxel against the kernel; and the tier-1 session through the command line | 0 / relative < 10⁻⁵ | 0 / 0 |
| `e2e/synthetic.spec.js` | Whole UI on a generated store: z-maps and out-of-range masks against the kernel | relative < 10⁻⁶ / exact | pass |
| `e2e/app.spec.js` | Whole UI on the tier-1 session, five markers, against VoxNorm | relative < 10⁻⁵ | 0 (26 s for five markers) |

Tier 1 was checked on one session (age 86, so age is clamped at every voxel).

ComBat (2026-12-14): `test/combat.test.js` matches VoxNorm's `apply_correction` value for value on the committed reference.

## Raw pipeline against VoxNorm (2026-12-18)

24 ADNI sessions, compared with VoxNorm run straight to UK Biobank space. Our maps and VoxNorm's are scored by the same command line and store. Pipeline at PR [#49](https://github.com/CoBrALab/VoxNormWeb/pull/49), `vendor/webapps` at `a7ab259a0`. Full history in issue [#21](https://github.com/CoBrALab/VoxNormWeb/issues/21).

### z-maps

Median Pearson r of the z-maps inside the mask:

| Susceptibility route | FA | MD | ICVF | ISOVF | OD |
|---|---|---|---|---|---|
| Reverse PE image (VoxNorm: topup; app: B-spline PE-polar), 12 sessions | 0.95 | 0.98 | 0.92 | 0.95 | 0.91 |
| No reverse PE image (VoxNorm: Synb0-DisCo + topup; app: SyN-SDC), 12 sessions | 0.69 | 0.65 | 0.70 | 0.64 | 0.64 |

VoxNorm against itself, on the same session twice: z r 0.98–0.99.

### Stage by stage

Medians over sessions, with the [min–max] range for the z-maps:

| Stage | Reverse PE (12) | No reverse PE (12) |
|---|---|---|
| native FA / MD | 0.95 / 0.98 | 0.81 / 0.86 |
| native ICVF / ISOVF / OD | 0.96 / 0.97 / 0.91 | 0.80 / 0.85 / 0.75 |
| UKB T1 | 0.998 | 0.96 |
| UKB FA / MD | 0.99 / 1.00 | 0.96 / 0.92 |
| UKB ICVF / ISOVF / OD | 0.95 / 1.00 / 0.98 | 0.84 / 0.91 / 0.90 |
| UKB probCSF / probWM | 1.00 / 1.00 | 0.99 / 0.99 |
| z FA | 0.95 [0.93–0.97] | 0.69 [0.39–0.74] |
| z MD | 0.98 [0.95–0.99] | 0.65 [0.41–0.76] |
| z ICVF | 0.92 [0.82–0.97] | 0.70 [0.43–0.77] |
| z ISOVF | 0.95 [0.91–0.97] | 0.64 [0.44–0.73] |
| z OD | 0.91 [0.88–0.96] | 0.64 [0.44–0.73] |
| z bias FA / MD / ICVF / ISOVF / OD | +0.04 / +0.00 / +0.00 / +0.00 / −0.02 | +0.18 / −0.10 / +0.09 / −0.07 / −0.19 |

The no-reverse-PE column was measured on 2026-12-17; PR #49 changed only the reverse-PE route.

### Each step on its own

| Step | Agreement with VoxNorm (median over sessions) |
|---|---|
| T1 reorient, SynthStrip, N4, denoising, `t1_norm` | r 1.0000; mask Dice 1.000 |
| SynthSeg tissue probabilities (full mode) | r 1.0000 |
| Field with a reverse image, against topup (100 pairs, 2026-12-16) | r 0.995 [0.956–0.999], slope 1.01 |
| Field without one, SyN-SDC against Synb0-DisCo + topup | r 0.04–0.59; about 60% of the spread |
| Eddy mask | Dice 0.95; no effect on the maps |
| Fit mask | Dice 0.97–0.99 |
| DTI fit on VoxNorm's eddy output | FA r 0.997, MD r 1.000 |
| NODDI fit on VoxNorm's eddy output | ICVF r 1.000, ISOVF r 1.000, OD r 0.999 |
| Registration and resampling with VoxNorm's inputs | z r 0.999–1.000; affine 0.053 mm and warp 0.054 mm RMS from VoxNorm's (C++ Greedy against its own rerun: 0.057 mm) |

## Susceptibility field with a reverse image (2026-12-16)

On the 100 reverse-PE b0 pairs of an SDC audit, against topup on the same pairs:

| | B-spline PE-polar | PyHySCO (before #47) |
|---|---|---|
| Field r with topup, median [range] | 0.995 [0.956–0.999] | 0.962 [0.740–0.987] |
| Slope on topup's field, median | 1.01 | 0.85 |
| Median \|difference\| after removing the offset | 0.82 Hz | |
| Time per pair, one thread (WebAssembly) | 19.5 s | |

The fields differ from topup's by a constant offset of up to 30 Hz in a few pairs. The FA-to-T1 registration absorbs it.

## SyN-SDC's T1 (2026-12-13)

On the 9 sessions without a reverse image then available, SyN-SDC given the pipeline's denoised T1 against the T1 of #36 (the rest of the pipeline identical):

| | Median | Range |
|---|---|---|
| Field r between the two | 0.985 | 0.962 to 0.993 |
| Change in z r against VoxNorm (FA, MD, ICVF, ISOVF, OD) | +0.000 to +0.002 | −0.009 to +0.007 |

The greedy calls of a run share one WebAssembly instance. In Node, its heap peaked at 1374 MiB in all 9 sessions, under the threaded build's 2 GiB cap; the T1 registration sets that peak, and SyN-SDC reaches 723 MiB.

## Timings

| What | Where | Time | Date |
|---|---|---|---|
| Raw preprocessing, one session with a reverse image | headless Chromium, no GPU, 8 threads, SynthSeg at the 1.5 mm testing setting | 11.0 min (B-spline PE-polar: 7 s) | 2026-12-16 |
| Raw pipeline, reverse-PE route | Node, 8 threads, 24 sessions at once on one 192-core node, SynthSeg at 1 mm | 18.3 min [15.7–19.1] per session; field 19 s; registration 170 s | 2026-12-18 |
| Raw pipeline, SyN-SDC route | same | 21.3 min [19.7–22.5] per session; field 204 s; registration 151 s | 2026-12-17 |
| Longest raw steps | Node, as above | T1 denoising about 350 s, shoreline about 220 s, registration about 165 s | 2026-12-17 |
| Scoring, five markers | app, tier-1 session | 26 s | 2026-12-08 |
| Scoring, one marker | command line, one core | about 4 s, about 420 MB peak memory | 2026-12-08 |
| ComBat model, three batches | app | about 22 MB to download, 0.2 s to read, about 25 MB kept per marker; 2 ms to correct a map | 2026-12-14 |

## Older results

- [`benchmark/RESULTS.md`](../benchmark/RESULTS.md): the speed and storage of the store and kernel against PCNtoolkit's archives, on the 0.1 store (2026-10). The benchmark no longer runs.
- [ADR-0001](../apps/voxnormweb/docs/adr/0001-cpu-f64-reference-gpu-f32.md): the retired WebGPU predictor's measurements (2026-10-18).
