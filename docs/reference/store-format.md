# The nmzarr 0.3 store, as the app reads it

The model store is a Zarr v3 group in nmzarr format 0.3, written by VoxNorm. The full format is VoxNorm's [nmzarr format reference](https://github.com/CoBrALab/VoxNorm/blob/main/docs/nmzarr/reference/format.md). This page lists the part that `@neurodesk/voxnormweb` reads ([`src/model-store/`](../../packages/voxnormweb/src/model-store/)) and the checks it makes. A store that fails a check is refused with a message; it is never scored.

## Tree

```text
<family>.zarr/
├── zarr.json        root attributes and consolidated metadata
├── mask             uint8   [n_i, n_j, n_k]   the grid's shape
├── affine           float64 [4, 4]            store voxel (i, j, k) → world mm
├── ijk              int32   [n_vox, 3]        the voxel index of each row
└── <MARKER>/        FA, MD, ICVF, ISOVF, OD
    ├── has_model      bool    [n_vox]
    ├── cov_used       bool    [n_vox, n_cov]
    ├── n_weights      int16   [n_vox]
    ├── n_var_weights  int16   [n_vox]
    ├── m              float64 [n_vox, D]
    ├── A_triu         float64 [n_vox, D(D+1)/2]
    ├── hyp            float64 [n_vox, n_hyp]
    ├── mean_knots     float64 [n_vox, n_cov, n_knots]
    ├── inscaler       float64 [n_vox, n_cov, 4]
    ├── outscaler      float64 [n_vox, 4]
    ├── be_map         int16   [n_vox, n_be_levels]
    ├── be_counts      int32   [n_vox, n_be_levels]
    └── cov_ranges     float64 [n_vox, n_cov, 2]
```

Arrays in the format that the app does not fetch: `gamma` (a copy of part of `hyp`), the min–max arrays, `be_cov_ranges`, `N` and `nlZ`.

## Root attributes read

| Attribute | Use |
|---|---|
| `nmzarr_format_version` | Must be `"0.3"`. |
| `family` | The store's family name, shown in the log and written in each z-map's `descrip`. |
| `markers` | The markers present. Names other than FA, MD, ICVF, ISOVF and OD are ignored. |
| `n_vox` | The number of rows of every array. `ijk` must hold `3 × n_vox` values. |

The metadata is read once, consolidated. A URL source reads it from `zarr.json`; there is no listing of folders.

## Marker attributes read

| Attribute | Check |
|---|---|
| `dims` | `D`, `n_hyp`, `n_knots`, `n_cov`, `n_be_levels`. `n_cov` and `n_be_levels` must match `covariates` and `be_level_columns`. `n_knots` ≥ 8 (a cubic B-spline); `n_hyp` ≥ `n_cov` + 4. |
| `covariates` | `Age` first, then any of `probCSF` and `probWM`, each at most once |
| `batch_effect_dims` | Must include `Sex` |
| `be_level_columns` | Each `effect=level`, with a known effect, for example `Scanner=cheadle` |
| `regression` | `type` BLR, `warp_name` warpsinharcsinh, `warp_reparam` true, `heteroskedastic` true, `fixed_effect` true, `fixed_effect_slope` false, `fixed_effect_var` false, `ard` false, `n_gamma` 2 |
| `regression_state` | `transfered` false (a transferred model is not supported) |
| `basis_mean` | B-spline of degree 3 without a linear term, alone or as the part of a `CompositeBasis` |
| `basis_var` | `linear`, on column 0 |
| `inscaler`, `outscaler`, `y_transform` | `standardize`, `standardize`, null |

Each array's data type, its number of rows (`n_vox`) and its number of values per row are checked against these sizes before any row is read.

## Reading

- One marker at a time, in blocks of 4 inner chunks of rows (16,384 voxels, about 45 MB of parameters, for the UK Biobank store). A marker is never held whole: its `A_triu` alone is about 790 MB.
- `has_model` is read once per marker. `be_counts` is summed over modelled voxels to pick the most common levels.
- Over HTTP, `zarr.json` and the small unsharded root arrays (`mask`, `affine`, `ijk`) are read with plain `GET` requests. The sharded marker arrays are read with Range requests: each shard's index with a suffix range (`bytes=-N`), with no `HEAD` request first, then the chunks with offset ranges. The host must support both.

## Levels

`applyLevels` picks the subject's sex and, for every other batch effect, the level with the most training rows summed over the modelled voxels (ties: the first level name in sorted order). This is what VoxNorm's `--mode apply` does for a site the store does not know (`relabel_unknown_batch`). With ComBat models, `combatLevels` takes `Scanner=Other` and `Sequence=UKB` where the store has them, otherwise the same levels.

## The UK Biobank store

| Property | Value |
|---|---|
| Family | `norm_models_BLR_synthseg` |
| Markers | FA, ICVF, ISOVF, MD, OD (and `jacobians_abs`, `jacobians_rel`, which the app ignores) |
| Grid | 97 × 115 × 97 at 2 mm |
| Store voxels (`n_vox`: the mask's voxels, the rows of every array) | 304,327 |
| Modelled voxels (`has_model`) | FA 285,079; MD 283,390; ICVF 280,639; ISOVF 250,141; OD 284,328 |
| `D` | 25 (rows are padded; each voxel uses 13, 19 or 25 weights) |
| Batch effects | Sex (0, 1), Scanner (cheadle, newcastle, reading), Sequence (UKB) |
| Most common levels | `Scanner=cheadle`, `Sequence=UKB` |
| Location | not public yet ([How to choose and serve a model store](../how-to/serve-model-store.md)) |
