# VoxNormWeb

VoxNormWeb scores one person's diffusion microstructure maps against voxelwise normative models of the UK Biobank population and writes a z-score map for each. Everything runs in the browser: the data are never uploaded, and the only downloads are the model store and, for raw data, pinned model files.

- **Raw DWI and T1** (the default): a diffusion series with its `.bval`, `.bvec` and BIDS sidecar, a T1-weighted image and, optionally, a reverse phase-encoding image. The app reproduces VoxNorm's preprocessing (SynthStrip, N4, denoising, SynthSeg on WebGPU; B-spline PE-polar, Synb0-DisCo or SyN-SDC; shoreline; DTI and NODDI fits; greedy registration), scores the maps, and takes the z-maps back to the subject's T1. A run takes 20 to 60 minutes.
- **Maps in UK Biobank space:** FA, MD, ICVF, ISOVF and OD maps in any subset, with the subject's SynthSeg CSF and WM probability maps, on the UK Biobank 2 mm grid.
- **Models:** a model store in nmzarr format 0.3, such as VoxNorm's `models_v03.zarr`, from a local folder or a URL. Each voxel and marker has a PCNtoolkit Bayesian linear regression on age and the log tissue probabilities, with sex, scanner and sequence as batch effects.
- **Site:** the subject is scored at their sex and at the store's most common scanner and sequence, as VoxNorm's `--mode apply` scores an unknown site, so site effects are not removed, unless the site's ComBat models are given.
- **Never extrapolated:** a covariate outside a voxel's training range is scored at the range's nearest end.
- **Output:** a z-map per marker (NIfTI, z-score intent; 0 where not scored) and, for maps, an out-of-range mask; for raw data, the z-maps and the processed T1 in the subject's native space.
- **Compute:** one float64 kernel on the CPU. On real subjects it reproduces VoxNorm's own z-maps voxel for voxel.

The store reader, the kernel, the image I/O and the raw pipeline are in [`@neurodesk/voxnormweb`](../../packages/voxnormweb/README.md), whose `voxnormweb` command line writes the same z-maps.

## Documentation

The full documentation is in the [VoxNormWeb repository](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/README.md):

- tutorials: [score your first maps](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/tutorials/score-maps.md), [score a raw session](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/tutorials/score-raw-session.md);
- how-to guides: [raw inputs](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/how-to/prepare-raw-inputs.md), [model stores](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/how-to/serve-model-store.md), [ComBat](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/how-to/use-combat-models.md), [outputs](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/how-to/read-outputs.md), [troubleshooting](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/how-to/troubleshoot.md);
- reference: [inputs and outputs](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/reference/inputs-outputs.md), [tests](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/reference/test-environment.md);
- results: [validation results and timings](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/results.md), with their dates;
- explanation: [architecture](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/explanation/architecture.md), [the normative model](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/explanation/normative-model.md), [the raw pipeline](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/explanation/raw-pipeline.md), [fidelity](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/explanation/fidelity.md).

In this folder: the [glossary](docs/GLOSSARY.md), the [architecture decision records](docs/adr/) and the [UK Biobank templates](assets/README.md).

## Code

| Path | Role |
|---|---|
| `src/main.ts` | The workflow: inputs, covariates, store and ComBat choice, runs, downloads and automation |
| `src/config.ts` | DOM-free settings and display rules (unit-tested) |
| `src/viewer.ts` | The NiiVue view of one z-map |
| `src/model-store/persistent-cache.ts` | Cache Storage for stores at commit-pinned Hugging Face URLs |
| `src/raw/inputs.ts` | Which dropped file is which, and what a raw run still needs |
| `src/raw/pipeline.ts` | The page's side of a raw run: templates, asset URLs, the workers |
| `src/raw/worker.js` | Runs `runRawPipeline` off the page |
| `src/raw/browser-tools.js` | The pipeline's tools, from the neurodesk packages' browser builds |
| `src/raw/threads.js` | How the thread budget is spent |
| `src/raw/denoise-slabs.js` | DenoiseImage in parallel z-slabs, with the one-thread result |
| `src/raw/fit-worker.js`, `src/raw/dtifit-worker.js` | The NODDI and DTI fit workers |
| `src/raw/native-worker.js` | Takes a raw run's z-maps back to the subject's T1 |
| `assets/` | The UK Biobank templates raw mode registers to |
| `e2e/` | Playwright specs, and `serve-store.mjs` |
| `test/` | Node tests |

## Tests

```bash
pnpm test              # Node tests and the type check
pnpm test:e2e          # Chromium on the built app
```

The specs that need real data skip without it. What each test needs is in [Tests and their environment](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/reference/test-environment.md).
