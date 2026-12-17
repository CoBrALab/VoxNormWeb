# Raw pipeline validation

These scripts run the raw DWI + T1 pipeline (`src/pipeline/`) in Node and compare it with VoxNorm, stage by stage, on the same sessions.
They need the cluster's data, and their outputs are UK Biobank-derived: keep them local and never commit them.

## Scripts

| Script | What it does |
|---|---|
| `run.mjs <bids session> <out dir> [reverse\|syn\|none]` | Runs the pipeline on one BIDS session and writes the UKB-space maps, every intermediate, and `run.json` (timings). |
| `node-tools.mjs` | The tools in Node, from `vendor/webapps`. |
| `score.sh <run> <nm session> <nm dwi dir> <age> <sex>` | Scores our maps and VoxNorm's maps with the same CLI, then runs `compare.py`. Markers missing on either side (NODDI on one shell) are left out. |
| `compare.py` | One row per stage: r, median and 95th percentile \|difference\|, both means (the bias), and Dice for masks. |
| `score_all.sh <runs> <nm results> <nm dwi root> <cohort dir>` | Scores every run, then runs `report.py`, which gives per-marker medians for each SDC route. `demographics.tsv`'s sex is F/female/0 or M/male/1 in any case; other values are skipped. |

## Environment

| Variable | Use | Default |
|---|---|---|
| `NMZARR_STORE` | The nmzarr 0.3 store | Required |
| `VOXNORM` | The VoxNorm checkout | `../VoxNorm`, next to this repository |
| `NM_PYTHON` | The Python to use | VoxNorm's `env/.venv` |
| `NM_UKB_TEMPLATES` | The UKB templates | `templates/UKB` in the VoxNorm checkout |
| `THREADS` | Threads per run | |
| `GREEDY_DIR`, `SDC_DIR`, `SYNTHSEG_DIR` | Use a neurodesk/webapps package checkout instead of the vendored one. `GREEDY_DIR` covers SyN-SDC's greedy calls as well as the T1 and FA registrations | The vendored packages |
| `SDC_REGISTRATION` | The SyN-SDC backend: `greedy` (as the app) or `ants` (with the distortion prior). An `SDC_DIR` from before neurodesk/webapps#1058 has only `ants` | `greedy` |
| `SYNTHSEG_MODE` | The SynthSeg mode | `default`, as in a01 |

`SYNTHSEG_MODE=default` needs neurodesk/webapps#1054. Until the vendored pin includes it, point `SYNTHSEG_DIR` at a checkout that has the fix.

## Reference

Compare against VoxNorm run directly to UKB (`data/results/test_adni_direct`), not through the ADNI intermediate template, because the app has no intermediate step.
There are no pass/fail thresholds: the aim is to match VoxNorm as closely as possible and to know where each remaining difference comes from.

## SyN-SDC's T1

SyN-SDC registers the mean b0 to the T1 that the pipeline has already N4-corrected and denoised (Rician DenoiseImage of the whole head). The sdc package masks and clips that T1 but does not denoise it again. sdcflows, and #36, gave it the N4 T1 and ran a Gaussian DenoiseImage after the mask and clip. Both registration routes (`SDC_REGISTRATION=greedy` and `ants`) use the pipeline's T1, so a comparison between them isolates the registration backend.

Measured on the 9 sessions without a reverse image (2026-12-13; greedy route, the rest of the pipeline identical), the pipeline's T1 against #36's:

| | Median | Range |
|---|---|---|
| Field r between the two | 0.985 | 0.962 to 0.993 |
| z r against test_adni_direct, change (FA, MD, ICVF, ISOVF, OD) | +0.000 to +0.002 | −0.009 to +0.007 |

The field changes a little; agreement with VoxNorm does not. The median z r against test_adni_direct is 0.59 to 0.66 per marker with either T1.

The greedy calls of a run (SyN-SDC, then the T1 and FA registrations) share one WebAssembly instance in the browser. In Node with `GREEDY_DIR` they do too, and its heap peaked at 1374 MiB in all 9 sessions, under the threaded build's 2 GiB cap. The T1 registration to UKB sets that peak; SyN-SDC reaches 723 MiB.

## B-spline PE-polar

With a reverse image, the field comes from B-spline PE-polar (`@neurodesk/pepolar`, neurodesk/webapps#1135), a clean-room estimator of topup's model. In Node it runs the single-threaded WebAssembly build: wasm-bindgen-rayon's thread pool needs Web Workers. Its sums run in a fixed order, so the field is the same as the browser's threaded build.

On the 100 reverse-PE b0 pairs of the SDC audit (2026-12-16), against topup on the same pairs:

| | B-spline PE-polar | PyHySCO (native) |
|---|---|---|
| Field r with topup, median [range] | 0.995 [0.956–0.999] | 0.962 [0.740–0.987] |
| Slope on topup's field, median | 1.01 | 0.85 |
| Median \|difference\| after removing the offset, median | 0.82 Hz | |
| Time per pair, one thread (WebAssembly) | 19.5 s | |

The fields differ from topup's by a constant offset of up to 30 Hz in a few sessions. A constant offset moves the whole image along the phase-encoding axis, which the method cannot tell apart from head motion between the two b0s; the FA-to-T1 registration absorbs it.

The total readout time is the sidecar's `TotalReadoutTime`, or 0.05 s without one. It does not change the maps (#27).
