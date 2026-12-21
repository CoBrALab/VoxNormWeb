# The normative model and how a subject is scored

This page explains what a VoxNormWeb z-score is: what the models are, how one subject is scored against them, and why the app makes the choices it does about site, clamping and missing voxels. The exact formula is in the kernel's header, [`packages/voxnormweb/src/predictor/kernel.js`](../../packages/voxnormweb/src/predictor/kernel.js).

## What the models describe

The models come from [VoxNorm](https://github.com/CoBrALab/VoxNorm), which fits them on UK Biobank. For each of five diffusion markers (FA and MD from DTI; ICVF, ISOVF and OD from NODDI) and for each modelled voxel of the UK Biobank 2 mm grid (250,000 to 285,000 per marker, of the store's 304,327 mask voxels), there is one model. It gives the distribution of that marker at that voxel in the population, as a function of:

- **age**;
- the subject's **CSF and white-matter probabilities** at that voxel, from SynthSeg, as log(p + 10⁻⁶);
- **sex, scanner and sequence**, as batch effects: each level shifts the mean.

The tissue probabilities are there because a 2 mm voxel mixes tissues, and the mix changes the diffusion values a great deal: a voxel next to a ventricle has a high MD whatever the subject's age. With the tissue probabilities as covariates, the model compares the subject with people whose voxel had the same mix.

Each voxel model is a Bayesian linear regression from PCNtoolkit 1.4.0 (the fork that saved VoxNorm's models, `gdevenyi/PCNToolkit@4219457`):

- the covariates enter through **cubic B-splines**, so the mean can bend with age;
- each voxel uses age and only those tissue covariates that improved its fit, so voxels differ in design (13, 19 or 25 weights);
- the noise is **heteroskedastic**: its variance depends on the covariates;
- a **sinh-arcsinh warp** lets the distribution be skewed and heavy-tailed: the model is normal in a warped space, not in the marker's own units.

## What a z-score is

To score a voxel, the kernel warps the subject's value into the model's space, and then asks how many standard deviations it lies from the model's mean there. The standard deviation includes both the population's spread and the model's own uncertainty at the subject's covariates.

So z = 0 means "as expected for someone of this age, sex and tissue mix, on the reference scanner"; z = −2 means lower than about 98% of such people. Because of the warp, z is not a linear rescaling of the raw value: two voxels with the same difference in FA can have different z.

## The site

The models know three UK Biobank scanners (cheadle, newcastle, reading) and one sequence. A new subject is from none of them. The app scores them as VoxNorm's `--mode apply` scores a site it has never seen: at the subject's own sex, and at the store's most common scanner and sequence (`cheadle`, `UKB`).

This means **site effects are not removed**. If your scanner gives FA 0.02 lower than UK Biobank's everywhere, every voxel's z is lower by that much. This is a limit of scoring one subject alone: estimating a site's offset needs many subjects from that site.

### Site effects and ComBat

A site that has many subjects can fit ComBat models with VoxNorm (`voxnorm combat --mode fit`). For each voxel and marker, a ComBat model holds the UK Biobank prior (grand mean, age and sex effects, scale) and each batch's location and scale (γ*, δ*). Before scoring a map, the app harmonizes it as `voxnorm combat --mode apply` does:

```text
Y_corrected = ((Y − m) / σ − γ*) / δ* · σ + m,    m = grand_mean + [age, sex] · beta_bio
```

with sex 0 for female and 1 for male. Voxels the model leaves out keep their value. The result is rounded to float32, as VoxNorm writes its matrices. The model's voxels are the store's voxels: both follow VoxNorm's `templates/UKB/mask_2mm_voxel_index.parquet`. The harmonized map is then scored at `Scanner=Other` and `Sequence=UKB` where the store has those levels, as `voxnorm normative --combat` does; the UK Biobank store has no `Other`, so it is scored at cheadle and UKB.

The app never picks a batch for you, and refuses to run if a model was not fitted on the chosen batch. A wrong batch would shift every z with no warning.

## Never extrapolated

Each voxel model was fitted on a range of each covariate: for age, about 45 to 82 years. B-splines extrapolate badly: outside the data they follow the end polynomial, which can turn sharply. So, as VoxNorm does, the app clamps every covariate to the voxel's training range before scoring: an 86-year-old is scored as the oldest people the model saw.

The z-score is then still defined, but it answers a slightly different question ("compared with the oldest people in the reference"). The command line writes an out-of-range mask recording where each covariate was clamped; in the web app, the log counts the voxels and **Hide clamped** in the viewer hides the voxels where a tissue probability was clamped. Tissue probabilities outside the training range happen most at the edge of the brain and next to the ventricles, where few training subjects had such a tissue mix.

## Voxels that are not scored

A voxel gets no z-score where the store has no model, where the map is 0 or not a number (VoxNorm's "missing"), where a tissue probability has no finite log, or, for ISOVF, where FA is 0 or not a number (outside the diffusion field of view). It also gets none where its model never saw one of the subject's levels (sex, scanner or sequence), or where the computed z is not a finite number. The file writes these voxels as 0, not NaN, because many NIfTI tools handle NaN badly ([ADR-0002](../../apps/voxnormweb/docs/adr/0002-missing-voxels-written-as-zero.md)). The viewer, which knows which voxels were scored, leaves them transparent.

## Why float64 on the CPU

Each voxel's posterior precision matrix is badly conditioned (its condition number reaches about 10⁸ for ISOVF), because the B-spline basis, the intercept and the sex columns are collinear. In float32, such a solve loses most of its digits; the first GPU version produced NaN in 8 ISOVF voxels. The kernel therefore computes in float64 on the CPU, and matches VoxNorm's own z-maps voxel for voxel. A GPU would not make a run faster either: most of the time goes to reading the parameters ([ADR-0001](../../apps/voxnormweb/docs/adr/0001-cpu-f64-reference-gpu-f32.md), [ADR-0003](../../apps/voxnormweb/docs/adr/0003-cpu-f64-only-gpu-retired.md)).

## Related

- [Inputs and outputs](../reference/inputs-outputs.md): the exact rules.
- [Fidelity](fidelity.md): how the scoring is checked against VoxNorm.
- [The nmzarr store](../reference/store-format.md): what each voxel model holds.
