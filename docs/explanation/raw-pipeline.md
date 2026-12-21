# The raw pipeline

The app reproduces VoxNorm's preprocessing in the browser, from a T1 and a diffusion series to the five maps in UK Biobank space, and then scores those maps as the command line does. This page explains each stage, the tool it uses, and why. The code is [`packages/voxnormweb/src/pipeline/index.js`](../../packages/voxnormweb/src/pipeline/index.js). Its comments name the VoxNorm step each stage follows (`a01`–`a05` for the T1 and the registration, `d01`–`d05` for diffusion).

The aim is to match VoxNorm as closely as possible, and to know where each remaining difference comes from. There are no pass/fail thresholds. How close it is now is in [Fidelity](fidelity.md).

## Overview

```mermaid
flowchart TD
  T1[T1] --> reorient[Reorient<br/>fslreorient2std]
  reorient --> mask[Brain mask<br/>SynthStrip, no CSF]
  mask --> n4[Bias correction<br/>N4]
  n4 --> den[Denoising<br/>DenoiseImage, Rician]
  den --> seg[Tissue probabilities<br/>SynthSeg]
  den --> norm[t1_norm<br/>scale 0 to 100]
  DWI[DWI series] --> field[Susceptibility field<br/>B-spline PE-polar or Synb0-DisCo]
  REV[Reverse PE image] -.-> field
  den -.->|Synb0-DisCo| field
  field --> eddy[Eddy currents and motion<br/>shoreline]
  DWI --> eddy
  eddy --> fits[DTI and NODDI fits<br/>niimath dtifit, AMICO]
  fits --> rigid[FA → T1 rigid<br/>greedy]
  norm --> rigid
  rigid --> ukb[T1 + FA → UK Biobank<br/>greedy affine and deformable]
  ukb --> resample[Maps to UK Biobank space]
  seg --> resample
  resample --> score[Scoring, as on the command line]
  score --> back[Z-maps back to the T1<br/>inverse warp and affine]
```

Every input is checked before the first tool runs: the correction, the phase-encoding direction, the gradients against the series, the shells, and the reverse image's dimensions and voxel size. A run that would fail after 20 minutes on a bad `.bvec` fails at once instead.

## T1

| Step | Tool | Notes |
|---|---|---|
| Reorient | `reorientToStd` (JavaScript) | As `fslreorient2std`: the voxels are permuted and flipped, never interpolated. |
| Brain mask | SynthStrip (ONNX Runtime), `--no-csf` | |
| Bias correction | ANTs N4 (WebAssembly) | VoxNorm's arguments, weighted by the mask. One thread: the threaded ITK build's result depends slightly on the thread count, while one thread matches ANTs byte for byte. |
| Denoising | ANTs DenoiseImage, Rician | The longest step. Run in z-slabs with a 16-slice halo, one single-threaded module per slab, which gives the one-thread result exactly ([#28](https://github.com/CoBrALab/VoxNormWeb/pull/28)). |
| `t1_norm` | JavaScript | Truncate to the masked quantiles, then scale the whole image to 0–100. |
| Tissue probabilities | SynthSeg (WebGPU) | Full mode, not `--fast`, as VoxNorm runs `mri_synthseg`. The tissue probabilities (GM, WM, CSF) are resampled onto the T1's grid. |

SynthSeg is the one step on the GPU. Its largest buffer takes 288 bytes per padded voxel, so a whole 1 mm head (about 4 GiB) does not fit in most browsers' buffer limits. The app runs it on a crop around the brain that keeps SynthSeg's 32-voxel grid and intensity rescale, sized to the device's limit. The fit is checked right after SynthStrip, so a device that is too small fails in a minute, not after the denoising. Whether the crop gives VoxNorm's tissue maps on a real GPU at 1 mm is still to be checked ([#23](https://github.com/CoBrALab/VoxNormWeb/issues/23)).

Full mode matters: SynthSeg's fast mode gave a CSF probability about 0.02 low everywhere, which biased the MD and ISOVF z-scores by +0.25 and +0.20. In full mode, the tissue maps match VoxNorm's (r 1.0000).

## Susceptibility field

Echo-planar diffusion images are stretched or compressed along the phase-encoding axis where the magnetic field is not uniform (near the sinuses and the ear canals). The field must be estimated and undone.

**With a reverse phase-encoding image: B-spline PE-polar.** Two images with opposite phase encoding are distorted in opposite directions, and the field that makes them agree is the distortion. VoxNorm uses FSL's topup for this. The app uses B-spline PE-polar (`@neurodesk/pepolar`, from [neurodesk/webapps#1135](https://github.com/neurodesk/webapps/pull/1135)), a clean-room estimator of topup's model, with its defaults as in upstream's sdc app. Its field agrees with topup's at r 0.995 with a slope of 1.01. It replaced PyHySCO, whose field had the right shape but was 12–28% too weak ([#47](https://github.com/CoBrALab/VoxNormWeb/pull/47)).

The reverse b0 goes onto the series' grid through the two affines before the field is estimated, when they differ ([#46](https://github.com/CoBrALab/VoxNormWeb/issues/46)). Scanners record an operator's move of the field of view between the two scans in the affine, and such moves are common (see [Results](../results.md#reverse-image-on-another-grid-2026-12-21)). Stacked voxel for voxel, a move looks like head motion. topup does not estimate motion along the phase-encoding axis, so it turns that part into a constant field offset. MRtrix's `dwifslpreproc`, sdcflows (fMRIPrep) and QSIPrep all resample the reverse images onto one grid for this reason, and VoxNorm's `d01` now does too.

B-spline PE-polar estimates the head's rigid motion between the two images together with the field. The field can still differ from topup's by a constant offset. A constant offset moves the whole image along the phase-encoding axis, which no method can tell apart from head motion between the two b0s. The FA-to-T1 registration absorbs it.

**Without one: Synb0-DisCo with the T1, as VoxNorm.** VoxNorm runs Synb0-DisCo: a network makes an undistorted b0 from the T1 and the distorted b0, and topup estimates the field between the real b0 and the synthetic one. The app runs the same network, Synb0-DisCo v3.1's five folds in ONNX, through `@neurodesk/sdc`'s port ([neurodesk/webapps#1236](https://github.com/neurodesk/webapps/pull/1236), [#45](https://github.com/CoBrALab/VoxNormWeb/issues/45)). It gives the port the series' first b0, as VoxNorm gives the container, and the T1 as the app has already preprocessed it (N4 and Rician denoising), where VoxNorm gives the T1 as acquired. The port then skips its own N4. Its z-maps match those from the T1 as acquired, and the step takes 73 s instead of 126 s in Node (see [Results](../results.md#which-t1-synb0-disco-gets-2026-12-21)). Neurodesk tools replace the container's: MindGrab for the brain mask (its own mask: SynthStrip's no-CSF mask is tighter than the template brain the T1 is registered to, and lowers the z-maps' agreement), greedy for `epi_reg` and the MNI registration, and B-spline PE-polar for topup, with the synthetic b0 as a target that the field does not distort (readout 0, [neurodesk/webapps#1235](https://github.com/neurodesk/webapps/pull/1235)) and the steps of Synb0-DisCo's `synb0.cnf`. shoreline then gets the field as on the reverse-image route. The field runs alongside SynthSeg, which uses the GPU in the browser, so it adds little to the run time.

The model files (five network folds and three MNI images, about 400 MB) come from neurodesk's Hugging Face dataset at a pinned commit. The app downloads them on the first run without a reverse image, checks each file's size and SHA-256, and keeps them in the browser's cache.

**No SyN-SDC.** The app once offered SyN-SDC, which estimates the field by registering the mean b0 to the T1 along the phase-encoding axis ([#36](https://github.com/CoBrALab/VoxNormWeb/pull/36), [#37](https://github.com/CoBrALab/VoxNormWeb/pull/37)). Its z-maps agreed with VoxNorm's less than Synb0-DisCo's in every session and for every marker (see [Results](../results.md#without-a-reverse-image-synb0-disco-against-voxnorms-topup-route-2026-12-20)), so it was removed ([ADR-0005](../../apps/voxnormweb/docs/adr/0005-syn-sdc-removed.md)).

**The readout time** scales the field in Hz into a displacement, and eddy scales it back, so its value does not change the maps. The app takes the sidecar's `TotalReadoutTime`, or 0.05 s, and does not ask for it ([#27](https://github.com/CoBrALab/VoxNormWeb/issues/27)).

## Eddy currents and motion

VoxNorm uses FSL's eddy, which is closed source. The app uses **shoreline** (`dwi-shoreline`), with eddy's options as VoxNorm sets them: 5 iterations, quadratic first-level and linear second-level eddy-current models, Jacobian resampling, outlier replacement (`--repol`, slice-wise), and the field from the previous stage. The prediction model is SHORE when there are at least 72 diffusion-weighted volumes, otherwise a Gaussian process. The eddy mask is BET (f = 0.6) on the first b0.

On the reverse phase-encoding route, shoreline also gets `--peas_pe`: when interspersed b0s anchor the head motion across the shells, the alignment between shells is restricted to the phase-encoding axis. This removed a drift along z between shells that had pulled ICVF down ([#49](https://github.com/CoBrALab/VoxNormWeb/pull/49), [neurodesk/webapps#1172](https://github.com/neurodesk/webapps/pull/1172)).

## Fits

The fits are masked with BET (f = 0.2) on the corrected series' first b0, as VoxNorm's `d03` does.

- **DTI**: niimath's `dtifit`, on the b0 volumes and the shell nearest b = 1000. One thread.
- **NODDI**: a WebAssembly port of AMICO, on the b0 volumes and the shells nearest b = 1000 and b = 2000, with the b-values rounded to those shells as AMICO does. The fibre directions come from an ordinary least-squares tensor fit (`directionFit: "ols"`), as in AMICO 2.x; the weighted fit had biased OD ([#49](https://github.com/CoBrALab/VoxNormWeb/pull/49)). The chunks run in parallel workers.

A series without two such shells gets DTI only.

## Registration to UK Biobank space

All registrations use **greedy-rs** (`@neurodesk/greedy`), a Rust port of Greedy, with VoxNorm's metrics and schedules:

1. **FA → T1, rigid**: normalized mutual information, masked by the T1 brain mask, started from the masks' centres of mass. Then the FA map is moved to the T1 to make the second channel.
2. **T1 + FA → UK Biobank template, affine then deformable**: both channels with weight 1, NCC 4×4×4, the template's mask as the fixed mask and the T1's as the moving mask, started from the centres of mass. The deformable stage is Greedy's default compositive update, as VoxNorm's `a03` runs it.

greedy-rs at first used a stationary-velocity update and handled the moving mask differently from C++ Greedy. With VoxNorm's own inputs, that alone held the z-maps to r 0.90–0.93. Since the fix, it gives r 0.999–1.000 ([#48](https://github.com/CoBrALab/VoxNormWeb/pull/48), [neurodesk/webapps#1154](https://github.com/neurodesk/webapps/pull/1154)).

The templates (T1 at 1 mm, FA, the 2 mm grid and the mask) ship with the app, in [`apps/voxnormweb/assets/`](../../apps/voxnormweb/assets/README.md).

There is no intermediate template. VoxNorm can register ADNI subjects through an ADNI template first; the app goes straight to UK Biobank, and is compared with VoxNorm run the same way.

## Maps in UK Biobank space

As VoxNorm's `a05`: each marker goes through warp ∘ affine ∘ rigid with a 4th-order B-spline, is denoised in UK Biobank space (DenoiseImage, Gaussian, scaled within its own extent) and is masked by its own extent and the T1 brain mask. ISOVF is the exception, as in `a05`: it is scaled and masked by the T1 brain mask alone, not by its own extent. The tissue maps go through warp ∘ affine with Gaussian interpolation. From here, the maps are scored with the same `scoreMap` step as the command line.

## Back to the subject's T1

The z-maps are computed in UK Biobank space, but a clinician or researcher looks at a subject in their own space. So, after scoring, `nativeOutputs` ([`native.js`](../../packages/voxnormweb/src/pipeline/native.js)) takes them back through the inverse of the registration: the inverse warp, solved per voxel as Greedy's `-iw` does, then the inverse affine ([#29](https://github.com/CoBrALab/VoxNormWeb/issues/29)).

- **The view** turns and moves the processed T1 into UK Biobank orientation, without scaling or shear: the rotation is the polar rotation of the 12-parameter affine. So the brain keeps its own shape and size, and the planes are the familiar ones. The readout gives the true z of the UK Biobank voxel under the crosshair.
- **The downloads** are on the T1's own orientation and extent, at 2 mm, so they open over the T1 in any viewer with no transform.

The z-maps are resampled with a 4th-order B-spline, and the scored region with nearest neighbour, so the B-spline does not overshoot at the region's edge. Better interpolation in both directions is open ([#30](https://github.com/CoBrALab/VoxNormWeb/issues/30)).

## Threads

The steps run one after another, so each tool gets the whole thread budget within its own limit. The one exception is Synb0-DisCo, which starts after the T1 denoising and runs alongside SynthSeg: in the browser SynthSeg is on the GPU, so the two do not share CPU threads. In the Node validation tools SynthSeg is on the CPU, so it waits for Synb0-DisCo ([`threads.js`](../../apps/voxnormweb/src/raw/threads.js)). The WebAssembly tools use shared memory, which needs a cross-origin isolated page. The pinned ITK-Wasm toolchain has no threads, so DenoiseImage is parallel by slabs instead. The limits are in [Inputs and outputs](../reference/inputs-outputs.md#threads).

## Related

- [Fidelity](fidelity.md): how close each stage is to VoxNorm.
- [How to prepare raw inputs](../how-to/prepare-raw-inputs.md).
- Issue [#21](https://github.com/CoBrALab/VoxNormWeb/issues/21) keeps the full stage-by-stage comparison.
