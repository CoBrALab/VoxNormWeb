# VoxNormWeb

Scoring one person's diffusion microstructure against voxelwise normative models of the UK Biobank population.

## Inputs

**Marker**:
One diffusion microstructure measure with its own normative models: FA, MD (from DTI), ICVF, ISOVF or OD (from NODDI).
_Avoid_: modality, metric, measure, response variable

**Map**:
One subject's image of one marker, already in UKB space.
_Avoid_: scan, volume, image (alone)

**UKB space**:
The UK Biobank 2 mm grid (97×115×97) that every map and every model shares. Also called template space.
_Avoid_: MNI space, standard space

**Native space**:
The subject's own T1 space. A raw run takes its z-maps back here, through the inverse of the T1 → UKB registration, for download.
_Avoid_: subject space, T1 space

**Tissue map**:
One subject's SynthSeg probability of CSF (probCSF) or of white matter (probWM) in UKB space. The models use its log as a covariate.
_Avoid_: segmentation, tissue mask, posterior

**Background image**:
A structural image of the subject shown under a z-map, for display only. In maps mode it is the user's T1-weighted or FLAIR image, registered to UKB space at any resolution. In raw mode it is the subject's processed T1, rigidly turned and moved into UKB orientation (not stretched), with the z-maps taken back onto it.
_Avoid_: anatomy, underlay, template

**Covariates**:
What the voxel models condition on: the subject's age, and at each voxel the log of the tissue maps' CSF and WM probabilities. Sex is a batch effect.
_Avoid_: demographics, metadata

**Batch effect**:
A grouping the models fit an offset for: sex, scanner and sequence. A subject is scored at their sex and at the store's most common scanner and sequence (apply mode), so site effects are not removed unless ComBat models are given. With them, a subject is scored at Scanner=Other where the store has that level, as VoxNorm's `normative --combat` does.
_Avoid_: site correction, harmonisation

## Models

**Store**:
The published set of trained voxel models for every marker, together with the UKB-space grid they live on.
_Avoid_: model file, database, zarr (alone)

**Voxel model**:
The fitted normative distribution of one marker at one voxel, as a function of the covariates.
_Avoid_: regression, fit, BLR (alone)

**Modelled voxel**:
A voxel of UKB space for which the store holds a voxel model of the marker in question.
_Avoid_: valid voxel, in-mask voxel

**ComBat model**:
A site's correction for one marker, fitted by VoxNorm's `combat --mode fit` and saved as `<marker>.npz`: per voxel, the UK Biobank prior (grand mean, age and sex effects, scale) and each batch's location and scale (gamma*, delta*). Optional; the user supplies it, as they supply the store.
_Avoid_: harmonisation model, ComBat prior (the prior is only part of it)

**Batch**:
The site or protocol a scan belongs to in a ComBat model, named as when the model was fitted. Not a batch effect of the store.
_Avoid_: site (alone), scanner

**Training range**:
The span of each covariate a voxel model was fitted on. A value outside it is clamped: scored at the range's nearest end, never extrapolated.
_Avoid_: covariate range, support

## Outputs

**Z-score**:
How many standard deviations a map's value lies from the voxel model's expectation for the subject's covariates.
_Avoid_: deviation, deviation score, centile

**Z-map**:
The image of z-scores for one map, zero wherever the voxel is not modelled, the map has no value, or either tissue probability has no finite log. An ISOVF z-map is also zero wherever FA is zero or not a number (outside the diffusion field of view).
_Avoid_: deviation map, result

**Harmonized map**:
A map after its marker's ComBat model removed the batch's location and scale (VoxNorm step 3, apply mode); its z-map is computed from it. Downloaded as `<MARKER>_combat.nii.gz` in maps mode.
_Avoid_: corrected map, ComBat map

**Out-of-range mask**:
For one marker, which covariates were clamped at each scored voxel: 1 age, 2 CSF, 4 WM, summed.
_Avoid_: extrapolation map, flag map
