# How to score many subjects on the command line

The `voxnormweb` command line scores one subject per run, the way the web app does, and writes the same files. This guide shows you how to run it over a whole cohort. Every option is in the [command line reference](../reference/command-line.md).

## Before you start

- Set up the repository as in [CONTRIBUTING.md](../../CONTRIBUTING.md#set-up). There is no packaged release yet, so you run the command line from the checkout: `node packages/voxnormweb/bin/voxnormweb.js`.
- Have a local copy of the model store (`--store`). The command line reads folders only, not URLs.
- Have each subject's maps on the UK Biobank 2 mm grid, with their `probCSF` and `probWM` maps: for example VoxNorm's `anat/maps_ukb_space/` outputs. For raw data, run each session through the web app or through the Node pipeline in `packages/voxnormweb/validation/raw-pipeline/` first.

Check the installation once:

```bash
node packages/voxnormweb/bin/voxnormweb.js self-check
```

## Write a table of subjects

Make a tab-separated file with one row per session, for example `subjects.tsv`:

```text
sub-01	ses-1	72	female
sub-02	ses-1	64.5	male
```

The age must be written in decimal digits (`64.5`, not `6.45e1`), and the sex must be `female` or `male`.

## Run every subject

Each subject needs its own output folder, because the command line never overwrites a file. This loop scores every row, writes `results/<subject>_<session>/`, and records the sessions that failed:

```bash
VOXNORMWEB="node packages/voxnormweb/bin/voxnormweb.js"
STORE=/path/to/models_v03.zarr
MAPS=/path/to/results        # holds <subject>/<session>/anat/maps_ukb_space/
mkdir -p results              # the logs go here before the command line runs

while IFS=$'\t' read -r sub ses age sex; do
  in="$MAPS/$sub/$ses/anat/maps_ukb_space"
  out="results/${sub}_${ses}"
  [ -e "$out" ] && continue                      # done already
  if ! $VOXNORMWEB --store "$STORE" --age "$age" --sex "$sex" \
      --prob-csf "$in/maps_UKB_probCSF.nii.gz" --prob-wm "$in/maps_UKB_probWM.nii.gz" \
      -o "$out" "$in"/maps_UKB_{dti_FA,dti_MD,noddi_ICVF,noddi_ISOVF,noddi_OD}.nii.gz \
      2> "${out}.log" > /dev/null; then
    echo "$sub $ses" >> failed.txt
  fi
done < subjects.tsv
```

The command line creates each session's output folder, but the shell opens the `.log` file before the command starts, so `results/` must exist first. A run that fails creates no output folder, so the `[ -e "$out" ]` test skips only the sessions that finished. Each session's messages (levels, unscored and clamped voxels) are in `results/<subject>_<session>.log`.

The command line takes the marker from the file name: `dti_FA` and `noddi_ICVF` work as they are. If your names do not say the marker, add `--marker FILE=MARKER` for each map.

## Run several subjects at once

Each run uses one CPU core; its memory and time per marker are on the [results page](../results.md#timings). To run 8 at once, write the loop's body as a script that takes one row, and use `xargs`:

```bash
xargs -P 8 -L 1 bash score-one.sh < subjects.tsv
```

## Check the results

- The exit status is 0 on success, 1 when the inputs or the scoring fail, and 2 on a usage error (for example an age that is not decimal digits).
- `grep -l "outside the training range" results/*.log` lists the sessions where a covariate was clamped. Age is clamped at every voxel for a subject outside the training ages.
- If the ISOVF map is given without the FA map, the run fails: ISOVF is scored only where FA is a number other than 0.
