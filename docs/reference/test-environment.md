# Tests and their environment

Every test, the command that runs it, and the data it needs. Tests that need data skip without it, and say which variable to set. Which tests to run for which change is in [CONTRIBUTING.md](../../CONTRIBUTING.md#test-your-change).

**Data rule.** The model store, the parity fixtures, the reference z-maps and subject sessions derive from UK Biobank or from subjects. Point the variables at local copies; never commit them or anything made from them.

## Commands

| Command | Runs |
|---|---|
| `pnpm test` (root) | the package's and the app's Node tests, and the app's type check |
| `pnpm --filter @neurodesk/voxnormweb test` | the package's Node tests (`packages/voxnormweb/test/*.test.js`) |
| `pnpm --filter voxnormweb test` | the app's Node tests (`apps/voxnormweb/test/*.test.js`) and `tsc --noEmit` |
| `pnpm --filter voxnormweb test:e2e` | the Playwright specs (`apps/voxnormweb/e2e/`) on the built app, served by `vite preview` |
| `pnpm check:docs` (root) | the links in every Markdown file and the `--help` text in the command line reference |

The e2e command builds the app first. With `NEURODESK_E2E_PREBUILT=1`, it uses `apps/voxnormweb/dist` as it is: run `pnpm build` first.

## Package tests (`packages/voxnormweb/test/`)

| File | Checks | Needs |
|---|---|---|
| `kernel.test.js` | the kernel against VoxNorm's fits to simulated data (committed reference, \|Δz\| < 10⁻⁶); the B-spline basis against scipy | nothing |
| `kernel.test.js` (fixtures) | the kernel against VoxNorm on real-store voxels | `test/fixtures/` from `validation/make_fixtures.py` |
| `model-store.test.js` | the store reader on the real store; the levels chosen; streamed rows against the fixtures | `NMZARR_STORE`; the fixtures for the parity part |
| `combat.test.js` | ComBat against VoxNorm's `apply_correction` (committed reference) | nothing |
| `cli.test.js` | the command line on a generated store, voxel by voxel | nothing |
| `cli.test.js` (tier 1) | a whole brain through the command line against VoxNorm's `--mode apply` z-maps | `NMZARR_STORE`, `VOXNORMWEB_E2E_DIR` |
| `end-to-end.test.js` (tier 1) | the module chain on whole brains against VoxNorm's z-maps | `NMZARR_STORE`, `VOXNORMWEB_E2E_DIR`; `VOXNORMWEB_E2E_SESSIONS` |
| `subject-image.test.js` | the image I/O on generated maps; a real template on the store's grid | nothing; `NMZARR_STORE` and `VOXNORMWEB_TEMPLATE_NIFTI` for the template part |
| `pipeline.test.js`, `native.test.js` | the raw pipeline's helpers and `nativeOutputs` on simulated volumes | the vendored greedy WebAssembly build, for the `nativeOutputs` tests |
| `config.test.js`, `synthetic-store.test.js` | names, messages, the generated store | nothing |

## App tests (`apps/voxnormweb/test/`)

| File | Checks | Needs |
|---|---|---|
| `config.test.js` | the app's configuration and display rules | nothing |
| `synb0-assets.test.js` | the Synb0-DisCo files the browser fetches: sizes and SHA-256 against the vendored `models/sdc-synb0.manifest.json`, the hosted folder, and `?synb0Models` | the vendored manifest (at the repository's root upstream) |
| `raw-inputs.test.js` | how raw files are sorted and what is still needed | nothing |
| `threads.test.js`, `denoise-slabs.test.js` | the thread plan; that slab denoising gives the one-thread result | nothing |
| `greedy-runner.test.js` | how the browser tools run Synb0-DisCo's greedy calls on the loaded greedy instance | nothing |
| `persistent-cache.test.js` | which store URLs are cached | nothing |
| `serve-store.test.js` | `e2e/serve-store.mjs`: plain GET, Range and suffix Range requests, 404 and 400 answers, and paths that try to leave the store | nothing |
| `offline.mjs` | the desktop (offline) workflow; run by upstream's checks | nothing |

## Browser tests (`apps/voxnormweb/e2e/`)

| Spec | Checks | Needs |
|---|---|---|
| `smoke.spec.js` | the page loads, isolated, with its controls | nothing |
| `synthetic.spec.js` | the whole UI on a generated store, with the preprocessing skipped ([`?preprocessed`](../how-to/set-threads-and-testing-settings.md#skip-the-preprocessing-testing-only)): native z-maps against the kernel, the readout, display, errors, automation | nothing |
| `combat.spec.js` | ComBat models in the UI on a generated store, the preprocessing skipped as above | nothing |
| `raw.spec.js` | a whole raw session through the UI | `VOXNORMWEB_RAW_SESSION`, `VOXNORMWEB_RAW_AGE`, `VOXNORMWEB_RAW_SEX`, `NMZARR_STORE`; WebGPU |

## Variables

| Variable | Used by | Value |
|---|---|---|
| `NMZARR_STORE` | package tests, `raw.spec.js`, validation scripts | a local nmzarr 0.3 store folder (`models_v03.zarr`) |
| `VOXNORMWEB_E2E_DIR` | `cli.test.js`, `end-to-end.test.js` | the output folder of `packages/voxnormweb/validation/applyukb_reference.sh`: VoxNorm's own `--mode apply` z-maps, one session at a time |
| `VOXNORMWEB_E2E_SESSIONS` | `end-to-end.test.js` | how many reference sessions to check; default 3 |
| `VOXNORMWEB_TEMPLATE_NIFTI` | `subject-image.test.js` | a UK Biobank 2 mm template NIfTI |
| `VOXNORMWEB_RAW_SESSION` | `raw.spec.js` | a BIDS session folder (with `anat/` and `dwi/`) |
| `VOXNORMWEB_RAW_AGE`, `VOXNORMWEB_RAW_SEX` | `raw.spec.js` | the subject's age and sex (`female` or `male`) |
| `VOXNORMWEB_RAW_HOURS` | `raw.spec.js` | the test's time limit in hours; default 3 |
| `VOXNORMWEB_RAW_THREADS` | `raw.spec.js` | fills **Threads**; empty for the default |
| `VOXNORMWEB_RAW_SYNTHSEG_VOXEL` | `raw.spec.js` | SynthSeg's voxel size, for software WebGPU (`1.5`); see [testing settings](../how-to/set-threads-and-testing-settings.md) |
| `VOXNORMWEB_RAW_KEEP` | `raw.spec.js` | `1`: also save `raw_intermediate.zip` |
| `VOXNORMWEB_RAW_CORRECTION` | `raw.spec.js` | a susceptibility correction to choose in place of the one the files give (`reverse`, `synb0`, `none`), e.g. `synb0` on a session with a reverse image |
| `VOXNORMWEB_SYNB0_MODELS` | `raw.spec.js` | a folder holding Synb0-DisCo's model files, served locally and passed as `?synb0Models` in place of the hosted folder |
| `VOXNORMWEB_MODEL_CACHE` | `raw.spec.js` | without internet: a folder holding the pinned Hugging Face files (SynthStrip, SynthSeg) at their URL paths, served from there |
| `NEURODESK_E2E_PREBUILT` | Playwright config | `1`: test the existing `dist/` without building |
| `TMPDIR` | Playwright | leave at the system default: downloads in the synthetic specs fail when it points to some network file systems |

The raw-pipeline validation scripts have their own variables (`VOXNORM`, `NM_PYTHON`, `NM_UKB_TEMPLATES`, `THREADS`, `GREEDY_DIR`, `SDC_DIR`, `SYNTHSEG_DIR`, `SYNB0_DIR`, `SYNTHSEG_MODE`, `SYNTHSEG_MAX_VOXELS`): see [`validation/raw-pipeline/README.md`](../../packages/voxnormweb/validation/raw-pipeline/README.md#environment).

Variables from before the renames (`NORMATIVE_*`, `NM_PIPELINE`) make the tests stop with a message that names the new variable.

## Outside these tests

There is no pull-request CI in this repository. The only workflow is the GitHub Pages deploy (`.github/workflows/deploy-pages.yml`), which builds the app on `main` and then checks every built file on the live site.
