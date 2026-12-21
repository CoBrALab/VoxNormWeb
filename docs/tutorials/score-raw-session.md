# Tutorial: score a raw session

In this tutorial, we will take one subject's raw diffusion and T1 scans and turn them into z-maps in the web app. The app does all the preprocessing in the browser: brain extraction, tissue maps, distortion and motion correction, the DTI and NODDI fits, and the registration to UK Biobank space. At the end, you will see the z-maps on the subject's own T1, and you will download them.

The run takes 20 to 60 minutes. Most of that time you only wait.

The [first tutorial](score-maps.md) shows the scoring and its outputs on the command line, with small example data. It is useful, not required, before this one.

## What you need

- **A desktop or laptop computer** with a recent Chrome or Edge. The tissue step (SynthSeg) needs WebGPU, which these browsers have.
- **One BIDS session** of one adult, with:
  - a T1-weighted image, for example `anat/sub-01_T1w.nii.gz`;
  - a diffusion series with b = 0, b ≈ 1000 and b ≈ 2000 volumes, and its `.bval`, `.bvec` and `.json` files, for example `dwi/sub-01_dwi.nii.gz`, `dwi/sub-01_dwi.bval`, `dwi/sub-01_dwi.bvec` and `dwi/sub-01_dwi.json`.
- **The subject's age and sex.**
- **A copy of the VoxNorm model store** (`models_v03.zarr`) in a local folder. The store is not public yet: ask the CoBrALab team for access.

## 1. Open the page

Open <https://cobralab.github.io/VoxNormWeb/>. The **Input** section takes the raw scans.

## 2. Give the app the session

1. Drop the `anat` folder's T1 on the box that says *Drop the T1, the DWI series with its .bval, .bvec and .json…*.

   The viewer shows the T1 at once. The app has not changed it yet.
2. Drop the four files of the diffusion series on the same box.

   The line under the box now says what the app found, for example `T1: sub-01_T1w.nii.gz · DWI: sub-01_dwi.nii.gz (103 volumes) · Reverse phase-encoding: —`. The status line says what is still needed.
3. Look at **Phase-encoding direction**. The app read it from the `.json` sidecar, for example `j-`. If it still says *Choose…*, the sidecar did not give it: ask whoever acquired the data, and choose it.

## 3. Choose the models and the subject

1. Under **Normative models**, click **Choose a local model store folder** and choose your copy of `models_v03.zarr`. Confirm that the site may read its files.
2. Under **Subject**, enter the subject's **Age** in years and choose their **Sex**.
3. Click **Compute z-maps**.

## 4. Wait for the preprocessing

The status line at the bottom names each step as it starts, and the bar shows the progress. The steps are, in order:

1. T1 brain mask (SynthStrip, no CSF)
2. T1 bias correction (N4)
3. T1 denoising (Rician): the longest step
4. Tissue probabilities (SynthSeg)
5. Susceptibility field (here Synb0-DisCo, with the T1; its first run downloads its model files, about 400 MB)
6. Eddy currents and motion (shoreline)
7. DTI and NODDI fits
8. FA → T1 (rigid) and the FA channel
9. T1 → UK Biobank template
10. Maps to UK Biobank space

Open **Technical log**, under the viewer, to see one line per step. Keep the tab open: closing it stops the run.

When the preprocessing ends, the log says `Preprocessing done in … min`. Then the app scores the maps, as in the first tutorial, and takes the z-maps back to the subject's T1. That takes less than a minute.

## 5. Look at the z-maps

The status line says the z-maps are ready, and the viewer shows the FA z-map over the subject's processed T1.

Notice that the brain keeps its own shape and size. The app has only turned and moved the T1 into the same orientation as UK Biobank space. It has not stretched it.

1. Click in the viewer. The line under it gives the true z of the UK Biobank voxel under the crosshair.
2. Under **Output**, click **View** next to `ICVF z-map in native space · 2 mm`.
3. Turn on **Hide clamped** in the viewer toolbar. Voxels where the subject's CSF or WM probability was outside the model's training range are hidden.

## 6. Download the results

Under **Output**, click **Download** next to each z-map, and next to `Processed T1 in native space · its own grid`. You get:

- `FA_zscore_native.nii.gz`, `MD_zscore_native.nii.gz`, `ICVF_zscore_native.nii.gz`, `ISOVF_zscore_native.nii.gz` and `OD_zscore_native.nii.gz`;
- `T1_processed_native.nii.gz`.

Open them together in any NIfTI viewer (for example FSLeyes or ITK-SNAP). They line up with no transform.

## What you did

You preprocessed one raw session in the browser, scored it against the normative models, and got z-maps in the subject's own space. Nothing left your computer except the requests for the model files.

## Next steps

- If your session has a reverse phase-encoding image, add it: the distortion correction is then much closer to VoxNorm's. See [How to prepare raw inputs](../how-to/prepare-raw-inputs.md).
- Read what each step does and why: [The raw pipeline](../explanation/raw-pipeline.md).
- See how close the results are to VoxNorm's: [Fidelity](../explanation/fidelity.md).
