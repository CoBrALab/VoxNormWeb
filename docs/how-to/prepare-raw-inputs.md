# How to prepare raw inputs

This guide shows you how to give the app's raw mode (**Raw DWI and T1**) the files it needs for one session, and how to check them before a run of 20 to 60 minutes. The full rules are in [Inputs and outputs](../reference/inputs-outputs.md#raw-mode-inputs).

## Gather the files

For one session, you need:

| File | Example | Required |
|---|---|---|
| T1-weighted image | `anat/sub-01_ses-1_T1w.nii.gz` | yes |
| DWI series | `dwi/sub-01_ses-1_dwi.nii.gz` | yes |
| Its b-values and gradient directions, in FSL's format | `…_dwi.bval`, `…_dwi.bvec` | yes |
| Its BIDS sidecar | `…_dwi.json` | no, but it gives the phase-encoding direction |
| A reverse phase-encoding image | `…_dir-PA_dwi.nii.gz` with its `.bval`, or `fmap/…_dir-PA_epi.nii.gz` | no, but it gives a much better distortion correction |

If your data are DICOM, convert them to BIDS first, for example with [dcm2niix](https://github.com/rordenlab/dcm2niix) or the Neurodesk dcm2niix app. dcm2niix writes the `.bval`, `.bvec` and `.json` files.

## Name the files so the app can sort them

The app sorts the files by name. It does not look at BIDS folders.

- **The DWI series** is an image with a `.bval` of the same name stem. Its `.bvec`, of the same stem, is needed before the run can start.
- **The reverse image** is either a second such series with its `.bval` (the one with fewer volumes; it needs no `.bvec`), or, without a second series, an image named `*_epi.nii` or `*_epi.nii.gz`.
- **The T1** is the image named `*_T1w.nii` or `*_T1w.nii.gz`. If no image has that name and there is only one other image, that image is the T1.

So, if you drop extra images (for example a FLAIR), name the T1 `*_T1w`. Files that fit no role are listed as not used.

You can drop the files at once or in turn, for example the `anat` folder, then the `dwi` folder. A file with the same name as one already given replaces it. **Remove raw files** clears them all.

## Check the diffusion series

The app checks these before the first step. If one fails, the run stops at once with a message.

- The `.bval` has one value per volume, and the `.bvec` has three rows of one value per volume.
- At least one volume has b < 50 (a b0).
- For FA and MD, the series has a shell near b = 1000. The app fits the tensor on the b0 and the shell nearest 1000.
- For ICVF, ISOVF and OD (NODDI), the series also has a second, distinct shell near b = 2000, and each of the two shells has at least 12 directions. b-values within 100 of each other count as one shell.

A single-shell series is not refused: the app makes FA and MD only, and the log says why there is no NODDI.

## Set the phase-encoding direction

The app reads `PhaseEncodingDirection` from the sidecar and fills **Phase-encoding direction**. If the box still says *Choose…*, choose the direction by hand (`i`, `i-`, `j`, `j-`, `k` or `k-`). Ask whoever acquired the data if you do not know it: a wrong direction gives a wrong distortion correction, with no error.

You do not need the total readout time. The app takes the sidecar's `TotalReadoutTime`, or 0.05 s without one. It does not change the maps ([#27](https://github.com/CoBrALab/VoxNormWeb/issues/27)).

## Add a reverse phase-encoding image, if you have one

A reverse image is a short scan with the opposite phase-encoding direction, for example `PA` when the series is `AP`. It can be:

- a second DWI series with its `.bval` (the app uses its first b0); or
- a BIDS field map `*_epi` (the app uses its first volume as the b0).

It must have the same dimensions as the series. The app takes it voxel for voxel, as VoxNorm's topup does: it does not compare the two images' affines. If the head moved between the two scans, B-spline PE-polar estimates that rigid motion together with the field ([#46](https://github.com/CoBrALab/VoxNormWeb/issues/46)).

With a reverse image, the app uses B-spline PE-polar for the distortion field. Without one, it uses Synb0-DisCo with the T1, as VoxNorm does, when its model files can be fetched, and SyN-SDC with the T1 otherwise. Both agree less with VoxNorm than the reverse-image route (see [Fidelity](../explanation/fidelity.md)).

## Check the correction before you run

Open **Subject → Advanced settings → Susceptibility correction**. The app chooses it from the files:

- **B-spline PE-polar (reverse phase-encoding image)** when it found a reverse image;
- **Synb0-DisCo (T1, no reverse image)** otherwise, when its model files can be fetched. They are not hosted yet, so this choice is greyed out unless the page URL names a folder that holds them (`?synb0Models=<folder URL>`, for testing);
- **SyN-SDC (T1, no reverse image)** otherwise.

If the reverse image you dropped is not detected, the box says Synb0-DisCo or SyN-SDC: check the reverse image's name. Choose **None** only to test: the maps are then not corrected for distortion.

## Check that the app is ready

After each drop, the line under the box gives what the app found, for example `T1: sub-01_T1w.nii.gz · DWI: sub-01_dwi.nii.gz (103 volumes) · Reverse phase-encoding: —`, and the files it does not use. The status line says `Raw data loaded · still needed: …` and names what is missing.

**Compute z-maps** stays disabled until the app has the T1, the series with both gradient files, a phase-encoding direction, the age and sex, and a model store.
