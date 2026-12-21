# Command line reference

`voxnormweb` scores one subject's maps against a local model store, as the web app does, and writes the same files. It is in `packages/voxnormweb/bin/voxnormweb.js`. There is no packaged release yet: run it from a checkout with `node packages/voxnormweb/bin/voxnormweb.js`, after the [setup](../../CONTRIBUTING.md#set-up).

## Synopsis

```text
voxnormweb --store STORE --age YEARS --sex female|male
           --prob-csf FILE --prob-wm FILE [-o OUTPUT_DIR]
           [--marker FILE=MARKER ...] MAP.nii[.gz] ...
voxnormweb self-check
voxnormweb --help
```

## Options

| Option | Value | Required | Meaning |
|---|---|---|---|
| `--store` | folder | yes | An nmzarr 0.3 model store folder, such as VoxNorm's `models_v03.zarr`. There is no default. URLs are not accepted. |
| `--age` | decimal digits | yes | Age at scan in years, above 0 and up to 120 (`66`, `66.5`). |
| `--sex` | `female` or `male` | yes | Picks the subject's level of the `Sex` batch effect. |
| `--prob-csf` | file | yes | The SynthSeg CSF probability map on the template grid. |
| `--prob-wm` | file | yes | The SynthSeg white-matter probability map on the template grid. |
| `-o`, `--output` | folder | no | Where to write. Default: the current folder. Created if missing. |
| `--marker` | `FILE=MARKER` | no | The marker of a map whose file name does not say it. `MARKER` is a marker or an alias (`NDI`, `FWF`, `FISO`, `ODI`), in any case. Can be repeated. `FILE` is the path as given, or its file name. |
| `-h`, `--help` | | | Print the help and exit. |

Each option may be given once, except `--marker`. The maps are the remaining arguments: FA, MD, ICVF, ISOVF or OD, at least one, each marker at most once. See [Inputs and outputs](inputs-outputs.md#command-line-inputs) for the grid and the file names.

## Sub-commands

| Command | What it does |
|---|---|
| `self-check` | Writes a generated store and map to a temporary folder, scores them, and checks the z-map against the float64 kernel. Needs no data. |

## Output

In the output folder, for each map:

- `<MARKER>_zscore.nii.gz`
- `<MARKER>_outside_range.nii.gz`

Their format is in [Inputs and outputs](inputs-outputs.md#command-line).

## Behaviour

- **Checks first.** The covariates, the tissue maps, each map's marker, the store's markers and each map's grid are all checked before any map is scored.
- **All or nothing.** The z-maps are held until every map is scored. A map that fails (for example a marker fitted with another design, or one where no voxel can be scored) stops the run with nothing written. If a write fails, the files this run already wrote are removed.
- **No overwriting.** An existing file is never overwritten, even one that appears during the run (files are opened with `wx`).
- **ISOVF** needs the FA map in the same run.
- **Resources.** One CPU core. The store is read in blocks of 16,384 voxels, so memory stays bounded; the measured time and peak memory per marker are on the [results page](../results.md#timings).

## Streams

| Stream | Content |
|---|---|
| standard output | scoring: the path of each z-map written, one per line; `self-check`: one line of JSON, for example `{"ok":true,"node":"v24.15.0","voxels":728,"scored":554}`; `--help`: the help text |
| standard error | scoring: progress, the levels each marker was scored at, and warnings (voxels not scored, covariates clamped), or the error; a usage error's message |

## Exit status

| Status | Meaning |
|---|---|
| 0 | Every map was scored and written. |
| 1 | The inputs or the scoring failed; nothing was written. |
| 2 | Usage error: a missing or repeated option, an age not written as decimal digits, no tissue maps, or no map. |

## `--help`

This is the command's own help text. `pnpm check:docs` fails if it differs from the command's output.

<!-- voxnormweb --help: begin -->
```text
Usage: voxnormweb --store STORE --age YEARS --sex female|male
                     --prob-csf FILE --prob-wm FILE [-o OUTPUT_DIR]
                     [--marker FILE=MARKER ...] MAP.nii[.gz] ...
       voxnormweb self-check

Scores one person's diffusion microstructure maps against the voxelwise
normative models of the UK Biobank population in STORE, as the VoxNormWeb
web app does, and writes for each map:

  OUTPUT_DIR/<MARKER>_zscore.nii.gz         z on the map's own grid, 0 where unscored
  OUTPUT_DIR/<MARKER>_outside_range.nii.gz  covariates clamped into the training
                                            range at each voxel: 1 age, 2 CSF, 4 WM

Each map is one of FA, MD, ICVF, ISOVF, OD, named in its file name (NDI, FWF/FISO and
ODI are also recognised) or given with --marker. The models use the person's
SynthSeg CSF and white-matter probabilities as covariates (--prob-csf,
--prob-wm). Every map must already be on the UK Biobank 2 mm template grid.
A name that also names a tissue probability (space-FA_label-WM_probseg) needs
--marker. ISOVF needs the FA map in the same run: it is scored only where FA
is a number other than 0.

The person is scored at the UK Biobank site and sequence the models know best
(VoxNorm's --mode apply for an unknown site), so site effects are not
removed. Age and tissue values outside a voxel's training range are scored at
the range's nearest end, never extrapolated.

Options:
  --store STORE         nmzarr model store folder (required)
  --age YEARS           age at scan (required)
  --sex female|male     sex (required)
  --prob-csf FILE       CSF probability map on the template grid (required)
  --prob-wm FILE        white-matter probability map on the template grid (required)
  -o, --output DIR      where to write the z-maps (default: current folder)
  --marker FILE=MARKER  marker of a map whose file name does not say it
                        (a marker or one of the aliases above)
  -h, --help            show this help

The outputs are written only when every map has been scored: a run that fails
writes nothing, and an existing file is never overwritten. Progress and
warnings (such as covariates outside a model's training range) go to standard
error; the written z-maps go to standard output. self-check scores a generated store and checks the result.

Exit status: 0 on success, 1 when scoring fails, 2 on a usage error.
```
<!-- voxnormweb --help: end -->
