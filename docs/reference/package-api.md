# Package API: `@neurodesk/voxnormweb`

The package holds the science of the app: the store reader, the float64 kernel, the image I/O, ComBat, the scoring step and the raw pipeline. The web app and the command line both use it. It is plain JavaScript (ES modules). The types of each module are in the `.d.ts` file next to it, and those files are the full, authoritative signatures: this page lists what each entry point exports and what it is for.

The package is private (not on npm). Inside this workspace, depend on it with `"@neurodesk/voxnormweb": "workspace:*"`.

## Example

Score one FA map in Node:

```js
import { readFile } from "node:fs/promises";
import { loadSubjectMap, scoreMap, tissueOnGrid } from "@neurodesk/voxnormweb";
import { openFolderStore } from "@neurodesk/voxnormweb/node";

const store = await openFolderStore("example/store");
const read = async (name) => loadSubjectMap(name, await readFile(`example/maps/${name}`));
const tissue = tissueOnGrid(store.grid, { probCSF: await read("sub-01_probCSF.nii"), probWM: await read("sub-01_probWM.nii") });
const result = await scoreMap({
  store,
  map: await read("sub-01_FA.nii"),
  marker: "FA",
  covariates: { age: 66.5, sex: "female" },
  tissue,
});
console.log(result.scored, result.levels, result.notices);
// result.nifti and result.outsideNifti are the two files' .nii.gz bytes.
```

With the data of the [first tutorial](../tutorials/score-maps.md), it prints `550 { Sex: '0', Scanner: 'cheadle', Sequence: 'UKB' }` and three notices.

## Entry points

| Import | Runs in | Source |
|---|---|---|
| `@neurodesk/voxnormweb` | browser and Node | [`src/index.js`](../../packages/voxnormweb/src/index.js) |
| `@neurodesk/voxnormweb/node` | Node | [`src/node.js`](../../packages/voxnormweb/src/node.js) |
| `@neurodesk/voxnormweb/pipeline` | browser worker and Node | [`src/pipeline/index.js`](../../packages/voxnormweb/src/pipeline/index.js) |
| `@neurodesk/voxnormweb/pipeline/t1` | browser and Node | [`src/pipeline/t1.js`](../../packages/voxnormweb/src/pipeline/t1.js) |
| `@neurodesk/voxnormweb/pipeline/settings` | browser and Node | [`src/pipeline/settings.js`](../../packages/voxnormweb/src/pipeline/settings.js) |
| `@neurodesk/voxnormweb/synthetic-store` | Node (it imports `node:fs/promises` and `node:path`) | [`src/synthetic-store.js`](../../packages/voxnormweb/src/synthetic-store.js) |

## `@neurodesk/voxnormweb`

The main entry point re-exports these modules.

### Model and constants ([`model.d.ts`](../../packages/voxnormweb/src/model.d.ts))

| Export | Kind | Description |
|---|---|---|
| `MARKERS` | constant | `["FA", "MD", "ICVF", "ISOVF", "OD"]` |
| `FIELD_OF_VIEW` | constant | Markers scored only where another marker's map is a number other than 0: `{ ISOVF: "FA" }` |
| `COVARIATES`, `TISSUE_COVARIATES` | constants | `["Age", "probCSF", "probWM"]`, `["probCSF", "probWM"]`, in the store's order |
| `LOG_OFFSET` | constant | 10⁻⁶: a tissue probability p enters the model as log(p + `LOG_OFFSET`) |
| `sexLevel(sex)` | function | The store level of a sex: `"0"` female, `"1"` male |
| `covariateBit(name)` | function | The bit of a covariate in an out-of-range mask: Age 1, probCSF 2, probWM 4 |
| `Marker`, `Covariate`, `Sex`, `Covariates`, `Grid`, `MarkerBlock`, `MarkerModel`, `Subject`, `ScoreCounts`, `ZmapResult` | types | The shared data types |

### Inputs and messages ([`config.d.ts`](../../packages/voxnormweb/src/config.d.ts))

| Export | Description |
|---|---|
| `guessMarker(fileName)`, `guessTissue(fileName)`, `guessRole(fileName)` | The marker, tissue map or either that a file name names, or `null` |
| `parseMarker(name)`, `isMarker(value)` | A marker from a name or alias, in any case |
| `parseCovariates(age, sex)` | `Covariates` from text, or `null` unless the age is decimal digits in (0, 120] and the sex is `female` or `male` |
| `zmapFileName(marker)`, `outsideFileName(marker)` | `<MARKER>_zscore.nii.gz`, `<MARKER>_outside_range.nii.gz` |
| `skippedNotices(counts)`, `clampingNotices(covariates, counts)`, `clampingSummary(…)`, `levelsText(levels)` | The status lines that the app and the command line print |

### Store reader ([`model-store/index.d.ts`](../../packages/voxnormweb/src/model-store/index.d.ts), [`design.d.ts`](../../packages/voxnormweb/src/model-store/design.d.ts), [`directory-store.d.ts`](../../packages/voxnormweb/src/model-store/directory-store.d.ts))

| Export | Description |
|---|---|
| `openModelStore(source)` | Opens a store from `{ kind: "url", url, fetch? }`, `{ kind: "directory", handle }` or `{ kind: "store", store, label }`. Checks the format version, and returns a `ModelStore`: `label`, `family`, `markers`, `grid` and `loadMarker(marker)`. |
| `FORMAT_VERSION` | `"0.3"` |
| `checkDesign(marker, attrs)`, `checkSizes(marker, sizes)` | Throw unless a marker was fitted with the design the kernel implements |
| `applyLevels(columns, totals, sex)` | The levels VoxNorm's `--mode apply` scores an unknown site at |
| `combatLevels(columns, totals, sex)`, `COMBAT_LEVELS` | The levels VoxNorm scores ComBat-harmonized data at |
| `parseLevelColumn(column)` | `"Scanner=cheadle"` → `{ effect, level }` |
| `directoryStore(root)`, `filesDirectory(files)` | A zarrita store over a `FileSystemDirectoryHandle`-like object, or over files from `<input webkitdirectory>` |

`MarkerModel.blocks()` streams a marker's voxel models in blocks; a marker is never held whole.

### Kernel ([`predictor/kernel.d.ts`](../../packages/voxnormweb/src/predictor/kernel.d.ts))

| Export | Description |
|---|---|
| `zmapCpu(model, subject, y, options?)` | Z-scores of `y` (one value per store voxel), streaming the marker's blocks; cancellable with `signal` |
| `createScorer(model, subject, y)` | The same, block by block: `score(block)`, then `result()` |
| `bsplineBasis(…)`, `choleskyLower(…)`, `levelColumns(…)` | The kernel's building blocks, exported for tests |
| `BLOCK` | Voxels scored between checks for cancellation |

### Subject images ([`subject-image/index.d.ts`](../../packages/voxnormweb/src/subject-image/index.d.ts))

| Export | Description |
|---|---|
| `loadSubjectMap(name, bytes)` | Reads a 3-D NIfTI-1 map (gzipped or not) as float64 |
| `gridMapping(map, grid)` | For each store voxel, the map's voxel; throws `GridMismatchError` unless the map samples the template grid exactly |
| `gatherToStore(map, mapping)` | The map's values in store voxel order |
| `scatterToNifti(…)`, `scatterMaskToNifti(…)` | The z-map and the out-of-range mask on the map's grid, as `.nii.gz` bytes |
| `displayNifti(…)`, `UNSCORED_DISPLAY` | The viewer's display copy |
| `readBackground(name, file)`, `fieldOfViewOverlap(background, zmap)` | A background image's header, and the fraction (0–1) of the z-map's bounding box that the background's box covers |
| `voxelAtMm(header)` | The voxel at a world position |

### ComBat ([`combat/index.d.ts`](../../packages/voxnormweb/src/combat/index.d.ts))

| Export | Description |
|---|---|
| `loadCombatModel(bytes, { marker, label? })` | Reads `voxnorm combat --mode fit`'s `<marker>.npz` |
| `harmonize(model, y, { batch, covariates })` | The map harmonized at the scan's batch; throws `CombatBatchError` for a batch the model does not know |
| `combatCovariates(bioNames, covariates)` | The scan's covariates in the model's order |
| `readNpy(bytes)`, `readNpz(bytes, names)` | NumPy file readers |
| `COMBAT_FORMAT` | `1` |

### Scoring ([`score.d.ts`](../../packages/voxnormweb/src/score.d.ts))

| Export | Description |
|---|---|
| `scoreMap(options)` | Scores one map against one marker's models, after ComBat when `combat` is given. Returns a `ScoredMap`: z, validity, out-of-range bits, counts, levels, notices, and both files as `.nii.gz` bytes. Throws `GridMismatchError`, `CombatBatchError` or `NothingScoredError`. |
| `tissueOnGrid(grid, maps)` | The tissue maps in store voxel order |
| `zmapDescription(family, marker, covariates)` | The z-map's NIfTI `descrip` |

## `@neurodesk/voxnormweb/node`

Node only ([`node.d.ts`](../../packages/voxnormweb/src/node.d.ts)).

| Export | Description |
|---|---|
| `openFolderStore(path)` | Opens a store in a local folder |
| `folderDirectory(path)` | A `DirectoryLike` over a local folder |
| `mapMarkers(maps, markers?)` | The marker of each map path, from `--marker`-style overrides or the file name |
| `scoreFiles(options)` | What the command line does: checks every input, scores every map, writes both files per map, all or nothing |
| `checkInstallation()` | What `voxnormweb self-check` does |

## `@neurodesk/voxnormweb/pipeline`

The raw DWI and T1 pipeline ([`pipeline/index.d.ts`](../../packages/voxnormweb/src/pipeline/index.d.ts), [`native.d.ts`](../../packages/voxnormweb/src/pipeline/native.d.ts), [`volume.d.ts`](../../packages/voxnormweb/src/pipeline/volume.d.ts)). It takes its tools as an argument, so the same code runs in the browser and in Node.

| Export | Description |
|---|---|
| `runRawPipeline({ inputs, templates, tools, onStep?, onLog?, signal? })` | Runs every step. Checks every input before the first tool runs. Returns the UK Biobank-space maps, what `nativeOutputs` needs, the intermediates, the fit plan, `reverseResampling` (how the reverse-PE b0 reached the series' grid, or `null` without one) and the timings. `onLog(line, level?)` gets the technical log's lines; `level` is `"warning"` for what the user should know about the result. |
| `nativeOutputs(options)` | Takes z-maps on the UK Biobank grid back to the subject's T1: the rigid view and the native-space downloads |
| `STEPS` | The steps in order, with labels and progress weights |
| `CORRECTIONS` | `["reverse", "synb0", "none"]` |
| `READOUT_TIME` | 0.05 s: the readout time used when the sidecar gives none |
| `GRID_TOLERANCE` | `{ offsetMm: 0.01, direction: 1e-4, spacingMm: 1e-3 }`: within the first two, the reverse-PE image is on the series' grid (MRtrix's tolerances); beyond the third, its voxel size differs and it is refused |
| `REVERSE_ROTATED_WARNING` | The log's warning when the reverse-PE image's axes point otherwise than the series' |
| `readVolume(bytes)`, `writeNifti(volume, options?)` | NIfTI I/O as float32 `Volume`s |
| `withData(like, data, frames?)` | A `Volume` with new voxels on another volume's grid |
| `RawInputs`, `RawTemplates`, `RawTools`, `RawResult`, `StepId`, `Correction`, `Volume`, `LogLevel`, `ReverseResampling` (`{ resampled, offsetMm, rotated }`) | Types |
| `comInit`, `maskedPercentile`, `nmDenoise`, `resampleToUkb`, `faInT1`, `reverseFirstB0` (checks the reverse-PE image, runs no tool), `reverseOnSeriesGrid` (its b0 on the padded series' grid), `withoutElapsed` | Stage helpers, exported so stages can be rerun from saved intermediates and tested |

`RawTools` is the seam between the pipeline and the tools: the browser set is [`apps/voxnormweb/src/raw/browser-tools.js`](../../apps/voxnormweb/src/raw/browser-tools.js), and the Node set is [`validation/raw-pipeline/node-tools.mjs`](../../packages/voxnormweb/validation/raw-pipeline/node-tools.mjs).

### `@neurodesk/voxnormweb/pipeline/t1`

T1 helpers ([`t1.d.ts`](../../packages/voxnormweb/src/pipeline/t1.d.ts)): `reorientToStd` (as `fslreorient2std`), `normalizeT1` (as VoxNorm's `t1_norm`), `histogramQuantile`, and SynthSeg's crop: `planSynthsegCrop`, `cropForSynthseg`, `SYNTHSEG_BYTES_PER_VOXEL` (288), `SYNTHSEG_MAX_VOXELS`.

### `@neurodesk/voxnormweb/pipeline/settings`

VoxNorm's tool settings ([`settings.d.ts`](../../packages/voxnormweb/src/pipeline/settings.d.ts)): `a01N4Arguments(files)` (N4's arguments) and `SYNTHSEG_OPTIONS` (`{ fast: false, ct: false }`).

## `@neurodesk/voxnormweb/synthetic-store`

A small store with random parameters, maps and ComBat models on its grid, for tests, `self-check` and the tutorial. Node only ([`synthetic-store.d.ts`](../../packages/voxnormweb/src/synthetic-store.d.ts)). Nothing in it is fitted to data.

| Export | Description |
|---|---|
| `syntheticModel({ shape?, seed?, markers? })` | A model on a small grid (12 × 14 × 12 by default) |
| `writeSyntheticStore(dir, model)` | Writes it as an nmzarr 0.3 store folder, sharded and compressed like the real store |
| `syntheticMap(model, marker, seed?, layout?)`, `syntheticTissue(model, seed?, layout?)` | Maps and tissue maps on its grid, in RAS, MINC or LAS layout |
| `syntheticNative(model)` | Identity registration inputs (`t1`, `t1Mask`, `affine`, `warpInverse`, `ukb`) on `model`'s grid, for `?preprocessed` tests |
| `syntheticParams(model, marker)` | The models of one marker as the store reader gives them |
| `syntheticCombatModel(…)`, `writeSyntheticCombat(…)` | ComBat models on its grid |
| `makeNifti`, `npyBytes`, `npzBytes`, `random`, `storeVoxelAt` | Helpers |
