# How to read the outputs

This guide shows you how to read the z-maps and masks the app writes, and how to use the viewer's controls. The exact format of each file is in [Inputs and outputs](../reference/inputs-outputs.md#outputs).

## Read a z-map

A z-map gives, at each voxel, how many standard deviations the subject's value lies from what the model expects for their age, sex and tissue probabilities. Negative z is below the expected value, positive z above.

- **0 means "not scored" as well as z = 0.** Voxels outside the models, where the map is 0 or not a number, or where a tissue probability has no log, are written as 0 ([ADR-0002](../../apps/voxnormweb/docs/adr/0002-missing-voxels-written-as-zero.md)). A scored voxel is almost never exactly 0, so in practice z = 0 marks an unscored voxel. In the app's viewer, unscored voxels are transparent and the readout says, for example, `FA not scored`.
- **ISOVF** is also 0 where FA is 0 or not a number (outside the diffusion field of view).
- **Site effects are not removed** unless you gave [ComBat models](use-combat-models.md). A whole map shifted to one side can be the site, not the subject.
- **The z-maps are not thresholded or corrected for multiple comparisons.** Many voxels pass |z| > 2 by chance alone.

## Read an out-of-range mask (maps mode)

`<MARKER>_outside_range.nii.gz` says, at each scored voxel, which covariates were outside the voxel model's training range and were clamped to its nearest end:

| Value | Clamped |
|---|---|
| 0 | nothing |
| 1 | age |
| 2 | CSF probability |
| 3 | age and CSF |
| 4 | WM probability |
| 5 | age and WM |
| 6 | CSF and WM |
| 7 | all three |

To get one covariate's voxels, test its bit. For example, in Python:

```python
import nibabel as nib, numpy as np
mask = np.asarray(nib.load("FA_outside_range.nii.gz").dataobj)
csf_clamped = (mask & 2) > 0
```

A clamped voxel is still scored, but less reliably: the model has not seen a subject like this one there. An age outside the training population's ages (about 45 to 82) sets bit 1 at most voxels, and the log says so.

Raw runs do not write these masks. The log gives the clamping instead, and **Hide clamped** shows it in the viewer.

## Read the native-space downloads (raw mode)

A raw run writes:

- `<MARKER>_zscore_native.nii.gz`: each z-map at 2 mm, on the subject's T1 orientation and extent;
- `T1_processed_native.nii.gz`: the processed T1 (bias-corrected, denoised, scaled 0 to 100) on its own grid, in `fslreorient2std` axis order.

They open together in any viewer, with no transform. The z-maps were computed in UK Biobank space and brought back through the inverse of the registration, with B-spline interpolation. Near the edge of the scored region, a native voxel mixes scored and unscored voxels. For the exact values, compare with the true z that the app's readout gives.

## Use the viewer

The toolbar above the viewer has:

| Control | What it does |
|---|---|
| **3-Plane**, **Axial**, **Coronal**, **Sagittal** | The layout |
| **±\|z\|** | The \|z\| where the colours reach their ends: 3 by default, from 0.5 to 20 |
| **Overlay** | One opacity for every scored voxel, when **From \|z\|** is off |
| **From \|z\|** | Over a background, each voxel's opacity grows with \|z\| and is full from the colour limit on |
| **Hide CSF** | Hides voxels where the subject's CSF probability is above 0.5 (on by default) |
| **Hide clamped** | Hides voxels of the shown marker where the CSF or WM probability was clamped (age is not counted) |

These change only the display. The downloads keep every scored voxel and its true value.

The line under the viewer gives the position and the true z of the voxel under the crosshair, for example `-12, 24.5, 30 mm · FA z = 1.234`. It adds:

- `CSF clamped`, `WM clamped` or `CSF and WM clamped` where a tissue probability was clamped;
- `hidden (CSF)` or `hidden (clamped)` where the voxel is hidden.

The viewer draws the z-map interpolated between its 2 mm voxels, so colours blend at the edges. Trust the readout, not the colour, for a voxel's value.

## Show the z-maps over the subject's anatomy (maps mode)

Drop a T1-weighted or FLAIR image that is registered to UK Biobank space on **Background image**. Any resolution works. The app checks that it covers the maps' field of view, but not that it is registered. It changes only the display.

In raw mode, the app shows the subject's processed T1 itself.

## Save every output at once

Under **Output**, **Save to local folder** writes every downloadable output to a folder you choose. It needs a browser with the File System Access API, such as Chrome or Edge.
