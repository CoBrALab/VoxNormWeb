# Raw pipeline validation

These scripts run the raw DWI + T1 pipeline (`src/pipeline/`) in Node and compare it with VoxNorm, stage by stage, on the same sessions.
They need the cluster's data, and their outputs are UK Biobank-derived: keep them local and never commit them.

## Scripts

| Script | What it does |
|---|---|
| `run.mjs <bids session> <out dir> [reverse\|synb0\|syn\|none]` | Runs the pipeline on one BIDS session and writes the UKB-space maps, every intermediate, and `run.json` (timings). Without a correction it takes VoxNorm's: `reverse` when the session has a reverse image, else `synb0`. Give `synb0` or `syn` to run a reverse-image session without its reverse image, and score it against VoxNorm's topup route. |
| `node-tools.mjs` | The tools in Node, from `vendor/webapps`. |
| `score.sh <run> <nm session> <nm dwi dir> <age> <sex>` | Scores our maps and VoxNorm's maps with the same CLI, then runs `compare.py`. Markers missing on either side (NODDI on one shell) are left out. |
| `compare.py` | One row per stage: r, median and 95th percentile \|difference\|, both means (the bias), and Dice for masks. |
| `score_all.sh <runs> <nm results> <nm dwi root> <cohort dir>` | Scores every run, then runs `report.py`, which gives per-marker medians for each of VoxNorm's SDC routes, and names the corrections our runs used. `demographics.tsv`'s sex is F/female/0 or M/male/1 in any case; other values are skipped. |

## Environment

| Variable | Use | Default |
|---|---|---|
| `NMZARR_STORE` | The nmzarr 0.3 store | Required |
| `VOXNORM` | The VoxNorm checkout | `../VoxNorm`, next to this repository |
| `NM_PYTHON` | The Python to use | VoxNorm's `env/.venv` |
| `NM_UKB_TEMPLATES` | The UKB templates | `templates/UKB` in the VoxNorm checkout |
| `THREADS` | Threads per run | |
| `GREEDY_DIR`, `SDC_DIR`, `SYNTHSEG_DIR` | Use a neurodesk/webapps package checkout instead of the vendored one. `GREEDY_DIR` covers SyN-SDC's greedy calls as well as the T1 and FA registrations; `SDC_DIR` covers SyN-SDC and Synb0-DisCo | The vendored packages |
| `SYNB0_DIR` | The folder that holds Synb0-DisCo's model files (`models/sdc-synb0.manifest.json` in vendor/webapps lists them, with their SHA-256). They are not hosted yet, so a run without a reverse image needs it, or the files in the sdc package's cache | The sdc package's cache |
| `SDC_REGISTRATION` | The SyN-SDC backend: `greedy` (as the app) or `ants` (with the distortion prior). An `SDC_DIR` from before neurodesk/webapps#1058 has only `ants` | `greedy` |
| `SYNTHSEG_MODE` | The SynthSeg mode | `default`, as in a01 |
| `SYNTHSEG_MAX_VOXELS` | Crop the T1 for SynthSeg as the browser must, to at most this many padded voxels (for example 7456540, a 2 GiB buffer) | No crop |

`SYNTHSEG_MODE=default` needs neurodesk/webapps#1054. Until the vendored pin includes it, point `SYNTHSEG_DIR` at a checkout that has the fix.

## Reference

Compare against VoxNorm run directly to UKB (`data/results/test_adni_direct`), not through the ADNI intermediate template, because the app has no intermediate step.
There are no pass/fail thresholds: the aim is to match VoxNorm as closely as possible and to know where each remaining difference comes from. The current numbers are on the [results page](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/results.md#raw-pipeline-against-voxnorm-2026-12-18), and the method is explained in [Fidelity](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/explanation/fidelity.md).

## SyN-SDC's T1

SyN-SDC registers the mean b0 to the T1 that the pipeline has already N4-corrected and denoised (Rician DenoiseImage of the whole head). The sdc package masks and clips that T1 but does not denoise it again. sdcflows, and #36, gave it the N4 T1 and ran a Gaussian DenoiseImage after the mask and clip. Both registration routes (`SDC_REGISTRATION=greedy` and `ants`) use the pipeline's T1, so a comparison between them isolates the registration backend.

The measured effect of this choice is on the [results page](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/results.md#syn-sdcs-t1-2026-12-13): the field changes a little, and agreement with VoxNorm does not.

The greedy calls of a run (SyN-SDC, then the T1 and FA registrations) share one WebAssembly instance in the browser, and in Node with `GREEDY_DIR` too.

## B-spline PE-polar

With a reverse image, the field comes from B-spline PE-polar (`@neurodesk/pepolar`, neurodesk/webapps#1135), a clean-room estimator of topup's model. In Node it runs the single-threaded WebAssembly build: wasm-bindgen-rayon's thread pool needs Web Workers. Its sums run in a fixed order, so the field is the same as the browser's threaded build.

Its field against topup's, on the 100 reverse-PE b0 pairs of the SDC audit, is on the [results page](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/results.md#susceptibility-field-with-a-reverse-image-2026-12-16). It can differ from topup's by a constant offset, which moves the whole image along the phase-encoding axis; the method cannot tell that apart from head motion between the two b0s, and the FA-to-T1 registration absorbs it.

The total readout time is the sidecar's `TotalReadoutTime`, or 0.05 s without one. It does not change the maps (#27).
