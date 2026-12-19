# Tutorial: score your first maps

In this tutorial, we will score one subject's diffusion maps against a set of normative models, two ways: on the command line, then in the web app. At the end, you will have a folder of z-maps and you will have looked at them in the viewer.

We use example data that you make yourself. The models have random parameters and the maps are random too, so the z-scores mean nothing. That is on purpose: the data are free to use and small, and every step is the same as with real data.

It takes about 15 minutes.

## What you need

- A computer with Git, Node 22.12 or later, and a recent Chrome, Edge or Firefox.
- This repository, set up as in [CONTRIBUTING.md](../../CONTRIBUTING.md#set-up) (clone, `git submodule update --init`, `bash tools/link-upstream.sh`).

## 1. Make the example data

From the root of the repository, run:

```bash
node docs/tutorials/make-example-data.mjs ~/voxnormweb-example
```

You will see:

```text
Wrote the example store to …/voxnormweb-example/store and its maps to …/voxnormweb-example/maps
```

Look in `~/voxnormweb-example/maps`. There are seven images:

- one map per marker: `sub-01_FA.nii`, `sub-01_MD.nii`, `sub-01_ICVF.nii`, `sub-01_ISOVF.nii` and `sub-01_OD.nii`;
- two tissue maps: `sub-01_probCSF.nii` and `sub-01_probWM.nii`.

`~/voxnormweb-example/store` is the model store: one folder per marker, and the grid that every map must be on.

## 2. Score the maps on the command line

Run:

```bash
node packages/voxnormweb/bin/voxnormweb.js \
  --store ~/voxnormweb-example/store --age 66.5 --sex female \
  --prob-csf ~/voxnormweb-example/maps/sub-01_probCSF.nii \
  --prob-wm ~/voxnormweb-example/maps/sub-01_probWM.nii \
  -o ~/voxnormweb-example/results \
  ~/voxnormweb-example/maps/sub-01_{FA,MD,ICVF,ISOVF,OD}.nii
```

The command reads each marker's models and scores its map. For each marker, it prints lines like these:

```text
FA: 550 voxels scored at Sex=0, Scanner=cheadle, Sequence=UKB
FA: 32 voxels not scored: the CSF or WM probability there is −1e-6 or less, or not a number, so its log is undefined
FA: CSF probability outside the training range at 15 voxels; scored at the range's nearest end
```

Notice the three kinds of line:

- the voxels scored, and the levels of the subject's sex, scanner and sequence they were scored at;
- the voxels that could not be scored (the example tissue maps have a few bad values on purpose);
- the voxels where a covariate was outside the model's training range. These are not extrapolated.

Last, it prints the paths of the five z-maps. Look in `~/voxnormweb-example/results`. For each marker there are two files:

- `FA_zscore.nii.gz`: the z-map;
- `FA_outside_range.nii.gz`: where each covariate was out of range.

Run the same command again. This time it stops with `Not overwriting …` and the list of files, and writes nothing: it never overwrites a file. Remove the `results` folder if you want to run it again.

## 3. Score the same maps in the web app

Open <https://cobralab.github.io/VoxNormWeb/> in your browser. The app runs on your computer: nothing you give it is uploaded.

1. Under **Input**, choose **Maps in UK Biobank space**.
2. Drop the seven files from `~/voxnormweb-example/maps` on the box that says *Drop FA, MD, ICVF, ISOVF or OD maps, and the probCSF and probWM maps*. A list of the seven files appears. Next to each file, the app shows what it guessed the file is from its name: FA, MD and the others, and the two probabilities.
3. Under **Normative models**, click **Choose a local model store folder** and choose `~/voxnormweb-example/store`. The browser asks you to confirm that the site may read the folder's files: confirm. The page reads them, and does not send them anywhere. Below the box, you see `store · 222 files`.
4. Under **Subject**, enter **Age** `66.5` and choose **Sex** `Female`.
5. Click **Compute z-maps**.

In less than a second, the status line at the bottom says `5 z-map(s) ready`. The viewer shows the FA z-map in three planes:

![The app after the run: the FA z-map in three planes, blue for negative and red for positive z](../images/tutorial-maps-result.png)

The example grid is small (12 × 14 × 12 voxels), so the maps look coarse. Real maps are on the UK Biobank 2 mm grid.

## 4. Look at the z-maps

1. Click in the viewer. The line under the viewer gives the z-score of the voxel under the crosshair.
2. In the viewer toolbar, change **±|z|** from 3 to 1. More voxels take the end colours: blue at −1 and below, red at +1 and above.
3. Clear **Hide CSF**. Voxels where the subject's CSF probability is above 0.5 come back.
4. Under **Output**, click **View** next to `MD z-map`. The viewer shows the MD z-map.
5. Click **Download** next to `MD z-map`. You get `MD_zscore.nii.gz`. It is the same file the command line wrote.

## What you did

You made a model store and a subject's maps, scored them on the command line and in the browser, and got the same z-maps both ways. You saw that:

- each map needs the subject's age, sex and two tissue maps;
- some voxels cannot be scored, and the log says why;
- covariates outside the training range are clamped, and the out-of-range mask says where.

## Next steps

- Score real data: get a model store ([How to choose and serve a model store](../how-to/serve-model-store.md)), or start from raw DWI and T1 ([Tutorial: score a raw session](score-raw-session.md)).
- Learn what a z-score means here: [The normative model](../explanation/normative-model.md).
- Read what each output file holds: [How to read the outputs](../how-to/read-outputs.md).
