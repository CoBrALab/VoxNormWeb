# Inputs and outputs

What the app and the command line take and write. Terms are defined in the [glossary](../../apps/voxnormweb/docs/GLOSSARY.md).

## Command line inputs

The command line scores maps that are already in UK Biobank space. The app takes raw data only ([Raw data inputs](#raw-data-inputs)) and makes these maps itself.

| Input | Format | Required | Notes |
|---|---|---|---|
| Maps | NIfTI-1, 3-D, `.nii` or `.nii.gz` | at least one | FA, MD, ICVF, ISOVF or OD, in any subset. Processed as in VoxNorm. |
| `probCSF`, `probWM` | NIfTI-1, 3-D | yes | The subject's SynthSeg CSF and WM probabilities, from 0 to 1. |
| Age | years | yes | Decimal digits (`66` or `66.5`), above 0 and up to 120. |
| Sex | `female` or `male` | yes | |
| Model store | nmzarr 0.3 folder | yes | See [the store](store-format.md) and [How to choose and serve a model store](../how-to/serve-model-store.md). |

### The grid

Every map and both tissue maps must sample the UK Biobank 2 mm template grid exactly: 97 × 115 × 97 voxels at 2 mm, the grid of the store's models. Any axis order and direction of that grid is accepted (for example RAS, LAS or MINC's order); the command line matches each voxel through the affines. Any other grid is refused with a message that says what differs.

### Markers from file names

The marker comes from the file name without `.nii` or `.nii.gz`, as a separate word (between characters that are not letters or digits), in any case:

| Marker | Names |
|---|---|
| FA | `FA` |
| MD | `MD` |
| ICVF | `ICVF`, `NDI` |
| ISOVF | `ISOVF`, `FWF`, `FISO` |
| OD | `OD`, `ODI` |
| probCSF | `probCSF`; also `CSF` when the name ends in `_probseg` |
| probWM | `probWM`; also `WM` when the name ends in `_probseg` |

`CSF` and `WM` alone name a tissue map only in a BIDS `*_probseg` name, because elsewhere they may name a mask. A name that names no role, or more than one (for example `space-FA_label-WM_probseg`), is not guessed: give `--marker FILE=MARKER`.

### Voxels that are not scored

In the app and on the command line, a voxel is scored only where all of these hold:

- the store has a voxel model of the marker there;
- the map's value is a number other than 0;
- both tissue probabilities are above −10⁻⁶ and are numbers, so that log(p + 10⁻⁶) is finite;
- for ISOVF, the FA map's value is a number other than 0;
- the voxel model was trained at every one of the subject's levels (sex, scanner and sequence);
- the computed z is a finite number.

## Raw data inputs

What the app takes.

| Input | Format | Required | How the app finds it |
|---|---|---|---|
| T1-weighted image | NIfTI-1, 3-D | yes | The last image named `*_T1w.nii[.gz]`; without one, the only image that fits no other role |
| DWI series | NIfTI-1, 4-D | yes | An image with a `.bval` of the same stem (its `.bvec` is needed to run, not to be found); with two, the one with more volumes |
| `.bval`, `.bvec` | FSL text | yes, for the series | Same stem as the series. `.bvec` has 3 rows. A reverse series needs its `.bval` only. |
| Sidecar | BIDS JSON | no | Same stem as the series. `PhaseEncodingDirection` and `TotalReadoutTime` are read. |
| Phase-encoding direction | `i`, `i-`, `j`, `j-`, `k` or `k-` | yes | From the sidecar, or chosen by hand |
| Reverse phase-encoding image | NIfTI-1 | no | The second series (with its `.bval`; its first b0 is used), or, without one, the last image named `*_epi.nii[.gz]` (its first volume is used) |
| Age | years | yes | Decimal digits (`66` or `66.5`), above 0 and up to 120. |
| Sex | `female` or `male` | yes | |
| Model store | nmzarr 0.3 folder or URL | yes | See [the store](store-format.md) and [How to choose and serve a model store](../how-to/serve-model-store.md). |
| ComBat models | a folder or a URL of `<MARKER>.npz` files from `voxnorm combat --mode fit` | no | With them, the scan's batch is required. See [How to harmonize with ComBat models](../how-to/use-combat-models.md). |

Files are added to the ones already given. A file with the name of one already given replaces it.

### Rules for the diffusion series

| Rule | Value |
|---|---|
| b0 | b < 50. At least one is required. |
| Shells | b-values within 100 of a shell's first value belong to it. |
| DTI | b0 and the shell nearest b = 1000 |
| NODDI | b0 and the shells nearest b = 1000 and b = 2000, if they are distinct and each has ≥ 12 directions; otherwise no ICVF, ISOVF or OD |
| Gradients | one b-value and one direction per volume |
| Total readout time | the sidecar's `TotalReadoutTime` if it is a positive number, otherwise 0.05 s. It does not change the maps. |
| Reverse image | the series' dimensions and voxel size. Its first b0 is taken voxel for voxel when its affine matches the series' (within 0.01 mm and 10⁻⁴ in direction, MRtrix's tolerances); otherwise it is resampled onto the series' grid through the affines (cubic B-spline). Axes that point otherwise also give a warning. The technical log notes a resampling, and the run's result records it (`reverseResampling`; in `?keepIntermediate`'s zip, `reverse_resampling.json`). |
| Odd slice counts | one empty slice added below the first, as VoxNorm's `pad_if_odd` does |

### Susceptibility correction

| Choice | When the app chooses it | Method |
|---|---|---|
| `reverse`: B-spline PE-polar | a reverse image is given | the field from the series' first b0 and the reverse image's b0 |
| `synb0`: Synb0-DisCo | no reverse image | a synthetic undistorted b0 from the T1 and the series' first b0, then B-spline PE-polar between that b0 and the synthetic one |
| `none` | never; chosen by hand | no field |

### Threads

**Advanced settings → Threads**: a whole number from 1 to the threads the browser reports (`navigator.hardwareConcurrency`). Default: 8, or fewer if the browser reports fewer.

| Tool | Threads |
|---|---|
| SynthStrip (ONNX Runtime) | the budget |
| DenoiseImage | the budget, as z-slabs run at once |
| NODDI fit | the budget, as chunk workers |
| B-spline PE-polar (also Synb0-DisCo's field) | the budget, at most 8 |
| Synb0-DisCo's five network folds (ONNX Runtime, one after another) | SynthStrip's threads |
| shoreline | the budget, at most 8 |
| greedy (registrations, Synb0-DisCo's registrations, the native view) | the budget, at most 8; 1 runs the single-threaded build |
| N4, BET, the DTI fit | 1 |
| MindGrab (Synb0-DisCo's T1 mask) | its own pool |

Every tool but the NODDI workers needs a cross-origin isolated page. Without isolation, preprocessing does not start.

## Outputs

### Command line

Written on each input map's own grid (same dimensions, affines and axis order), gzipped.

| File | Data type | Header | Values |
|---|---|---|---|
| `<MARKER>_zscore.nii.gz` | float32 | intent 5 (z-score), `intent_name` `z-score`; `descrip` gives the store family, marker, age and sex; `cal_min` −3, `cal_max` 3 | z; 0 where not scored |
| `<MARKER>_outside_range.nii.gz` | uint8 | intent 0; `cal_min` 0, `cal_max` 7 | sum of 1 (age), 2 (CSF), 4 (WM) clamped; 0 where nothing was clamped or the voxel was not scored |

z is not clipped.

### App

| File | Grid | Data type | Values |
|---|---|---|---|
| `<MARKER>_zscore_native.nii.gz` | 2 mm, the T1's orientation and extent | float32, intent 5 | z, interpolated with a 4th-order B-spline from UK Biobank space; 0 outside the scored region |
| `T1_processed_native.nii.gz` | the T1's own grid, in `fslreorient2std` axis order | float32 | the T1 after N4 and Rician denoising, scaled 0 to 100 |

The app writes no out-of-range masks and no UK Biobank-space files, except with the [`?keepIntermediate`](../how-to/set-threads-and-testing-settings.md#download-every-intermediate-testing-only) testing setting.

### Levels

The subject is scored at these batch-effect levels:

| Run | Sex | Scanner and Sequence |
|---|---|---|
| Without ComBat | the subject's (`Sex=0` female, `Sex=1` male) | for each, the level with the most training rows (UK Biobank: `cheadle`, `UKB`) |
| With ComBat | the subject's | `Scanner=Other` and `Sequence=UKB` where the store has them, otherwise as without ComBat |

The command line prints the levels for each marker, and the app writes them to the log.
