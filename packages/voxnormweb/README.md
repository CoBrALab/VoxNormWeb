# @neurodesk/voxnormweb

The science of the VoxNormWeb web app: it reads the model store, computes the float64 z-scores, reads and writes the images, applies ComBat models and runs the raw DWI and T1 pipeline. The web app imports it from here, and its `voxnormweb` command line runs it in Node. The terms are defined in the app's [glossary](../../apps/voxnormweb/docs/GLOSSARY.md), and the design decisions are in its [ADRs](../../apps/voxnormweb/docs/adr/).

## Command line

`voxnormweb` scores maps already in UK Biobank space with the same float64 kernel the web app uses, writing UK Biobank-space z-maps and out-of-range masks:

```bash
voxnormweb --store models_v03.zarr --age 72 --sex female \
  --prob-csf sub-01_probCSF.nii.gz --prob-wm sub-01_probWM.nii.gz -o results \
  sub-01_FA.nii.gz sub-01_MD.nii.gz sub-01_ICVF.nii.gz sub-01_ISOVF.nii.gz sub-01_OD.nii.gz
```

It writes `<MARKER>_zscore.nii.gz` and `<MARKER>_outside_range.nii.gz` for each map, only once every map is scored, and never overwrites a file. `voxnormweb self-check` checks the installation on a generated store.

There is no packaged release yet: it comes with the public store. Until then, run it from a checkout:

```bash
node packages/voxnormweb/bin/voxnormweb.js --help
```

Every option, the exit status and the behaviour are in the [command line reference](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/reference/command-line.md). To score a cohort, see [How to score many subjects](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/how-to/batch-command-line.md).

## Code

| Path | Role |
|---|---|
| `src/model-store/` | Opens an nmzarr 0.3 store from a URL, a folder or any zarrita store, checks its model design and layout, and streams one marker's voxel models in blocks. `design.js` also picks the levels a subject is scored at |
| `src/predictor/kernel.js` | The float64 z-score kernel: VoxNorm's BLR prediction for its SynthSeg design, with every covariate clamped to the training range |
| `src/subject-image/` | Reads a map, matches it to the store grid through the affines, and writes the z-map and out-of-range NIfTIs |
| `src/combat/` | Reads a site's ComBat model (`<marker>.npz`) and harmonizes a map with it |
| `src/score.js` | Scores one map against one marker's models. The web app and the command line both call it |
| `src/pipeline/` | The raw DWI and T1 pipeline, with its tools injected, and `nativeOutputs` |
| `src/node.js` | Node only: a store in a local folder, maps and z-maps as files, `self-check` |
| `src/synthetic-store.js` | A small store with random parameters and maps on its grid, for `self-check` and the tests |
| `bin/voxnormweb.js` | The command line |
| `validation/` | The Python oracle, which runs VoxNorm's own code, and the raw pipeline's validation against VoxNorm |
| `scripts/prepare_store_release.py` | Writes the store's release manifest |

The modules are plain JavaScript. Their types are in the `.d.ts` file next to each one. What each entry point exports is in the [package API reference](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/reference/package-api.md).

## Tests

```bash
pnpm --filter @neurodesk/voxnormweb test
```

The tests need no data. They check the kernel against VoxNorm's fits to simulated data and ComBat against VoxNorm's own correction (both committed in `test/reference/`), the store reader and the image I/O on a generated store, and the command line end to end. The validation results and timings are on the [results page](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/results.md). Tests that need real data skip without it; what each needs is in [Tests and their environment](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/reference/test-environment.md).
