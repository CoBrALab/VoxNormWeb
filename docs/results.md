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
| `e2e/synthetic.spec.js` | Whole UI on a generated store, preprocessing skipped (`?preprocessed`, identity registration): native z-maps against the kernel (2026-12-21) | relative < 10⁻⁶ | 0 |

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

VoxNorm against itself, on the same session twice: z r 0.98–0.99. For the app's Synb0-DisCo route, measured against VoxNorm's topup route, see [Without a reverse image](#without-a-reverse-image-synb0-disco-against-voxnorms-topup-route-2026-12-20).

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

## Without a reverse image: Synb0-DisCo against VoxNorm's topup route (2026-12-20)

The 12 sessions with a reverse image, run **without** it, and scored against VoxNorm's topup route on the same sessions: the reference uses the real reverse image, so it shows how close each route without one comes to a measured field. Synb0-DisCo is `@neurodesk/sdc`'s port ([neurodesk/webapps#1236](https://github.com/neurodesk/webapps/pull/1236), `vendor/webapps` at `a858b1a41`; [#45](https://github.com/CoBrALab/VoxNormWeb/issues/45)), SyN-SDC the previous fallback, removed from the app since (2026-12-21) on these results; the reverse-image row is the [run above](#raw-pipeline-against-voxnorm-2026-12-18). Node, 8 threads per run, 24 runs at once on one 192-core node.

| Median [min–max] over 12 sessions | FA | MD | ICVF | ISOVF | OD |
|---|---|---|---|---|---|
| z r, Synb0-DisCo | 0.88 [0.83–0.89] | 0.87 [0.81–0.90] | 0.85 [0.76–0.91] | 0.84 [0.79–0.86] | 0.83 [0.79–0.88] |
| z r, SyN-SDC | 0.67 [0.55–0.80] | 0.64 [0.51–0.82] | 0.69 [0.48–0.80] | 0.61 [0.48–0.79] | 0.67 [0.53–0.79] |
| z r, with the reverse image (B-spline PE-polar) | 0.95 [0.93–0.97] | 0.98 [0.95–0.99] | 0.92 [0.82–0.97] | 0.95 [0.91–0.97] | 0.91 [0.88–0.96] |
| z r gain, Synb0-DisCo − SyN-SDC (paired) | +0.18 [+0.08, +0.29] | +0.21 [+0.07, +0.31] | +0.16 [+0.06, +0.28] | +0.21 [+0.06, +0.31] | +0.16 [+0.07, +0.26] |
| median \|dz\|, Synb0-DisCo / SyN-SDC / reverse | 0.20 / 0.37 / 0.11 | 0.17 / 0.33 / 0.07 | 0.24 / 0.40 / 0.16 | 0.24 / 0.41 / 0.13 | 0.24 / 0.37 / 0.16 |
| z bias, Synb0-DisCo / SyN-SDC / reverse | +0.05 / +0.17 / +0.04 | +0.02 / −0.03 / +0.00 | +0.02 / +0.09 / +0.00 | +0.03 / +0.01 / +0.00 | −0.03 / −0.08 / −0.02 |
| UKB map r, Synb0-DisCo / SyN-SDC / reverse | 0.98 / 0.96 / 0.99 | 0.97 / 0.93 / 1.00 | 0.90 / 0.84 / 0.95 | 0.97 / 0.91 / 0.99 | 0.96 / 0.93 / 0.98 |
| native map r, Synb0-DisCo / SyN-SDC / reverse | 0.90 / 0.82 / 0.95 | 0.94 / 0.85 / 0.98 | 0.88 / 0.79 / 0.96 | 0.92 / 0.85 / 0.97 | 0.85 / 0.74 / 0.91 |

Synb0-DisCo's z r is higher than SyN-SDC's in every session, for every marker, and 0.06–0.11 below the route with the reverse image.

The field, against topup's (rebuilt from VoxNorm's `topup_fieldcoef`) inside VoxNorm's eddy mask:

| Median [min–max] over 12 sessions | Synb0-DisCo | SyN-SDC | B-spline PE-polar with the reverse image (100 pairs, 2026-12-16) |
|---|---|---|---|
| Field r with topup | 0.917 [0.898–0.950] | 0.545 [0.437–0.685] | 0.995 [0.956–0.999] |
| Slope on topup's field | 0.70 [0.65–0.72] | 0.29 [0.24–0.46] | 1.01 |
| Median \|difference\| after removing the offset | 4.6 Hz [3.0–5.4] | 10.8 Hz [4.8–15.7] | 0.82 Hz |

Synb0-DisCo's field has topup's shape but about 70% of its strength, in every session. That is what remains between this route and the one with the reverse image.

| Run time per session (Node) | Synb0-DisCo | SyN-SDC |
|---|---|---|
| Whole pipeline | 20.0 min [17.7–20.8] | 21.4 min [18.8–22.2] |
| Field step | 126 s | 205 s |
| Peak memory | 16.5 GB (set by other steps) | 16.5 GB |
| Field step in the browser (session A, 8 threads) | 96 s | |
| Browser memory during the field step (Chromium RSS, summed) | 11.9 GB; the run's peak, 13.5 GB, is in the DTI and NODDI fits | |

## Which T1 Synb0-DisCo gets (2026-12-21)

The same 12 sessions without their reverse image, scored against VoxNorm's topup route, with four T1 inputs to Synb0-DisCo ([#45](https://github.com/CoBrALab/VoxNormWeb/issues/45), `vendor/webapps` at `53068cbfe`). Node, 5 threads per run; the T1 as acquired gives the same z-maps at 8 threads. Median [min–max] over 12 sessions.

| T1 given to Synb0-DisCo | FA z r | MD z r | ICVF z r | ISOVF z r | OD z r | Field step | Registration Dice |
|---|---|---|---|---|---|---|---|
| As acquired (VoxNorm's input; MindGrab mask and N4 in the port) | 0.875 [0.83–0.89] | 0.871 [0.81–0.90] | 0.850 [0.76–0.91] | 0.837 [0.79–0.86] | 0.826 [0.79–0.88] | 126 s | 0.895 [0.888] |
| **N4 + denoised, MindGrab mask, no second N4 (the app)** | 0.876 [0.83–0.89] | 0.871 [0.82–0.90] | 0.847 [0.76–0.91] | 0.839 [0.79–0.87] | 0.827 [0.79–0.88] | 73 s | 0.898 [0.890] |
| N4 + denoised, SynthStrip no-CSF mask, no second N4 | 0.870 [0.82–0.88] | 0.867 [0.81–0.89] | 0.845 [0.75–0.91] | 0.833 [0.78–0.85] | 0.823 [0.78–0.87] | 53 s | 0.862 [0.842] |
| N4 + denoised, SynthStrip mask, the port's N4 again | 0.859 [0.80–0.88] | 0.854 [0.79–0.89] | 0.841 [0.75–0.91] | 0.822 [0.76–0.85] | 0.814 [0.77–0.86] | 110 s | 0.862 [0.842] |

The app's input against the T1 as acquired, paired: z r +0.0004 to +0.0011 (median per marker), higher in 8 or 9 of the 12 sessions; its field against topup's r 0.923 and slope 0.70 (0.917 and 0.69 as acquired). SynthStrip's tighter mask costs about 0.005 z r, and a second N4 about 0.01–0.02.

## Susceptibility field with a reverse image (2026-12-16)

On the 100 reverse-PE b0 pairs of an SDC audit, against topup on the same pairs:

| | B-spline PE-polar | PyHySCO (before #47) |
|---|---|---|
| Field r with topup, median [range] | 0.995 [0.956–0.999] | 0.962 [0.740–0.987] |
| Slope on topup's field, median | 1.01 | 0.85 |
| Median \|difference\| after removing the offset | 0.82 Hz | |
| Time per pair, one thread (WebAssembly) | 19.5 s | |

The fields differ from topup's by a constant offset of up to 30 Hz in a few pairs. The FA-to-T1 registration absorbs it. Most of that offset was topup's, from reverse images on another grid: see the next section.

## Reverse image on another grid (2026-12-21)

The same 100 pairs ([#46](https://github.com/CoBrALab/VoxNormWeb/issues/46)). In 19, the reverse image's affine differs from the series' by more than 0.01 mm: translations only, up to 7.5 mm along the phase encoding, none rotated. The image content follows the affines (in the test session with the largest shift: offset 1.35 and 0.98 voxels along x and z, against 1.31 and 0.87 from the affines), so the field of view moved, not the head.

topup (b02b0.cnf) on those 19 pairs, the reverse b0 stacked voxel for voxel as before, against resampled onto the series' grid through the affines (VoxNorm's new `d01`):

| | Voxel for voxel | Resampled |
|---|---|---|
| \|mean field over the head\|, median / max | 7.9 / 35.8 Hz | 3.1 / 14.5 Hz |
| topup's x/z motion of the reverse b0, largest | 6.2 mm | 1.4 mm |
| Median \|B-spline PE-polar − topup\| (PE-polar on the voxel-for-voxel pairs; unshifted pairs: 4.2 Hz) | 9.2 Hz | 4.7 Hz |

Voxel for voxel, topup puts the shift along the phase encoding into a constant field offset of dy / (2 · readout time · voxel size): 29.5 Hz predicted and 29.4 Hz measured in the pair with the largest shift (7.5 mm). Four pairs taken voxel for voxel in both runs: field r ≥ 0.997, mean fields within 0.2 Hz. The app and VoxNorm resample the reverse b0 the same way (r 1.0; differences within int16 rounding).

The raw pipeline with this change (PR [#59](https://github.com/CoBrALab/VoxNormWeb/pull/59)) on the 12 sessions with a reverse image, against VoxNorm as in the [run above](#raw-pipeline-against-voxnorm-2026-12-18) (Node, 8 threads, 12 runs at once). Three sessions are resampled (0.04, 1.54 and 2.62 mm). VoxNorm's reference for them still stacks the b0s voxel for voxel, so this checks that nothing else moved, not the gain:

| Median z r over 12 sessions | FA | MD | ICVF | ISOVF | OD |
|---|---|---|---|---|---|
| Before (2026-12-18) | 0.953 | 0.983 | 0.923 | 0.946 | 0.913 |
| With resampling (2026-12-21) | 0.952 | 0.983 | 0.922 | 0.947 | 0.912 |

In the three resampled sessions z r moves by at most 0.004, as much as in the nine that this change does not touch.

## SyN-SDC's T1 (2026-12-13)

SyN-SDC has since been removed from the app; this section stays as the record.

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
| Raw preprocessing, the same session without its reverse image, Synb0-DisCo | same | 17.3 min (Synb0-DisCo: 96 s, of which 5 s per network fold; its field is Node's, median \|difference\| 0.008 Hz) | 2026-12-20 |
| Raw preprocessing, the same session, Synb0-DisCo on the preprocessed T1 alongside SynthSeg | same | 14.2 min, of which T1 denoising 4.2 min (70 s in another run on the same node type: that step varies); Synb0-DisCo 63 s, all during SynthSeg (Dice 0.899, as Node's) | 2026-12-21 |
| Raw pipeline, reverse-PE route | Node, 8 threads, 24 sessions at once on one 192-core node, SynthSeg at 1 mm | 18.3 min [15.7–19.1] per session; field 19 s; registration 170 s | 2026-12-18 |
| Raw pipeline, SyN-SDC route | same | 21.3 min [19.7–22.5] per session; field 204 s; registration 151 s | 2026-12-17 |
| Raw pipeline, Synb0-DisCo route (12 reverse-PE sessions without their reverse image) | same | 20.0 min [17.7–20.8] per session; field 126 s | 2026-12-20 |
| Longest raw steps | Node, as above | T1 denoising about 350 s, shoreline about 220 s, registration about 165 s | 2026-12-17 |
| Scoring, five markers | app, tier-1 session | 26 s | 2026-12-08 |
| Scoring, one marker | command line, one core | about 4 s, about 420 MB peak memory | 2026-12-08 |
| ComBat model, three batches | app | about 22 MB to download, 0.2 s to read, about 25 MB kept per marker; 2 ms to correct a map | 2026-12-14 |

## Older results

- [`benchmark/RESULTS.md`](../benchmark/RESULTS.md): the speed and storage of the store and kernel against PCNtoolkit's archives, on the 0.1 store (2026-10). The benchmark no longer runs.
- [ADR-0001](../apps/voxnormweb/docs/adr/0001-cpu-f64-reference-gpu-f32.md): the retired WebGPU predictor's measurements (2026-10-18).
