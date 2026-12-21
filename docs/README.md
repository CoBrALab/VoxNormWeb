# VoxNormWeb documentation

VoxNormWeb scores one person's diffusion microstructure maps (FA, MD, ICVF, ISOVF, OD) against voxelwise normative models of the UK Biobank population: in the browser from raw DWI and T1 scans, or on the command line from maps already in UK Biobank space. These pages are organized by what you want to do.

## If you are new

Start with the tutorials. They take you through a whole run, step by step.

- [Tutorial: score your first maps on the command line](tutorials/score-maps.md), with example data anyone can make (10 minutes).
- [Tutorial: score a raw session](tutorials/score-raw-session.md), from a T1 and a diffusion series to z-maps on the subject's T1 (about an hour, mostly waiting).

## How-to guides

For when you know what you want to do.

- [Prepare raw inputs](how-to/prepare-raw-inputs.md): file names, the phase-encoding direction, a reverse phase-encoding image.
- [Choose and serve a model store](how-to/serve-model-store.md): a local folder, `serve-store.mjs`, a web host, the cache.
- [Harmonize with ComBat models](how-to/use-combat-models.md).
- [Read the outputs](how-to/read-outputs.md): z-maps, native-space downloads, the command line's out-of-range masks, the viewer's controls.
- [Score many subjects on the command line](how-to/batch-command-line.md).
- [Set the threads and the testing settings](how-to/set-threads-and-testing-settings.md).
- [Troubleshooting](how-to/troubleshoot.md).

## Reference

Facts to look up.

- [Inputs and outputs](reference/inputs-outputs.md): every input and file, its grid, data type and header.
- [Command line](reference/command-line.md): every option, the exit status, `--help`.
- [Package API](reference/package-api.md): what `@neurodesk/voxnormweb` exports.
- [The nmzarr 0.3 store](reference/store-format.md), as the app reads it.
- [Tests and their environment](reference/test-environment.md): every test, its command and the variables it needs.
- [Glossary](../apps/voxnormweb/docs/GLOSSARY.md): the terms these pages use.

## Explanation

Background, design and reasons.

- [Architecture](explanation/architecture.md): the page, the workers, the pipeline, the scoring and the viewer, with a diagram.
- [The normative model](explanation/normative-model.md): what a z-score is here, the site, clamping and missing voxels.
- [The raw pipeline](explanation/raw-pipeline.md): each stage, its tool and why.
- [Fidelity](explanation/fidelity.md): how the app is checked against VoxNorm, and what differs.
- Architecture decision records:
  - [ADR-0001](../apps/voxnormweb/docs/adr/0001-cpu-f64-reference-gpu-f32.md): CPU float64 is the reference predictor, WebGPU float32 is checked against it (superseded).
  - [ADR-0002](../apps/voxnormweb/docs/adr/0002-missing-voxels-written-as-zero.md): unmodelled and missing voxels are written as 0.
  - [ADR-0003](../apps/voxnormweb/docs/adr/0003-cpu-f64-only-gpu-retired.md): one float64 kernel on the CPU; the WebGPU predictor is retired.
  - [ADR-0004](../apps/voxnormweb/docs/adr/0004-synb0-preprocessed-t1-alongside-synthseg.md): Synb0-DisCo gets the preprocessed T1 with MindGrab's mask, and runs alongside SynthSeg.
  - [ADR-0005](../apps/voxnormweb/docs/adr/0005-syn-sdc-removed.md): SyN-SDC is removed; without a reverse image the field comes from Synb0-DisCo only.
  - [ADR-0006](../apps/voxnormweb/docs/adr/0006-raw-input-only-web-app.md): the web app takes raw DWI and T1 only; UKB-space maps are scored on the command line.

## Results

- [Results](results.md): validation results and timings, with their dates.

## For contributors

- [CONTRIBUTING.md](../CONTRIBUTING.md): set up, branches and pull requests, which tests to run, the data rules, how to write the docs.
- [Maintaining the upstream link](maintaining-upstream.md): the `vendor/webapps` pin, `upstream/registry.patch`, the upstream pull request, the Pages site.
- [Raw pipeline validation scripts](../packages/voxnormweb/validation/raw-pipeline/README.md).
- [UK Biobank templates](../apps/voxnormweb/assets/README.md).
