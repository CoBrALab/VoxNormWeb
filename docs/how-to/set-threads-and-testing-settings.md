# How to set the threads and the testing settings

## Set the threads for a raw run

Raw preprocessing uses 8 CPU threads by default, or every thread the browser reports if it reports fewer. To change it:

1. Open **Subject → Advanced settings**.
2. In **Threads**, enter a whole number from 1 to the number of threads the browser reports. Leave it empty for the default.

Use fewer threads to keep the computer responsive during a run. More than 8 helps only the steps that have no cap of 8: SynthStrip, the denoising and the NODDI fit. The log's `Threads:` line at the start of a run says how many each tool got. The rules are in [Inputs and outputs](../reference/inputs-outputs.md#threads).

The threads have no effect in maps mode, and the scoring of a raw run does not use them.

## Run SynthSeg at a coarser voxel size (testing only)

Software WebGPU (for example SwiftShader on a machine without a GPU) has 1 GiB buffers, too small for SynthSeg at 1 mm. To test every step there, add `?synthsegVoxelSize=1.5` to the page address:

```text
https://cobralab.github.io/VoxNormWeb/?synthsegVoxelSize=1.5
```

The value can be from 1 to 3 mm. The tissue maps then differ from VoxNorm's, so the z-maps do too. The app never sets this itself, and you should not use it for results.

## Download every intermediate (testing only)

Add `?keepIntermediate` to the page address. At the end of the preprocessing, the app downloads `raw_intermediate.zip`, which holds:

- `maps_UKB_<name>.nii`: the maps in UK Biobank space that the app then scores (FA, MD, ICVF, ISOVF, OD, probCSF, probWM, the mask and the T1);
- `intermediate/<name>.nii` and `intermediate/<name>.mat`: every intermediate image and transform;
- `timings.json`: the seconds each step took.

Use them to compare a browser run with a Node run of `packages/voxnormweb/validation/raw-pipeline/run.mjs`, or with VoxNorm.

Both settings can be combined: `?synthsegVoxelSize=1.5&keepIntermediate`.

## Use Synb0-DisCo before its model files are hosted (testing only)

Without a reverse image, VoxNorm estimates the distortion field with Synb0-DisCo. The app can too, but its model files (five network folds and three MNI images, about 400 MB) are not hosted yet: upstream has to decide first whether it may redistribute weights trained on HCP and BLSA data. To test the route, serve a folder that holds the eight files that `vendor/webapps/models/sdc-synb0.manifest.json` lists, with CORS allowed, and add its address to the page address:

```text
https://cobralab.github.io/VoxNormWeb/?synb0Models=http://127.0.0.1:8000/
```

`node apps/voxnormweb/e2e/serve-store.mjs <folder> 8000` serves a folder this way. The app checks each file's size and SHA-256 and keeps it in the browser's cache. **Synb0-DisCo (T1, no reverse image)** then becomes the default correction for a session without a reverse image. Without the parameter, that choice is greyed out and the app uses SyN-SDC.
