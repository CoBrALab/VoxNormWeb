# Fidelity: how the app is checked against VoxNorm

VoxNormWeb exists to give the same z-maps as VoxNorm without a cluster. This page explains how that is checked, what matches exactly, and what does not and why. The current numbers are on the dated [results page](../results.md).

## Two questions, checked separately

1. **Given the same maps, does the app give VoxNorm's z-scores?** This is the scoring: the store reader, the kernel, the image I/O.
2. **Given the same raw scans, does the app make VoxNorm's maps?** This is the raw pipeline.

They are kept apart because their answers are of different kinds. The scoring is arithmetic: it should match to rounding, and it does. The raw pipeline uses other tools than VoxNorm's for some steps, so some difference is expected, and the work is to know where it comes from and to shrink it.

## The scoring: an exact match

The oracle is VoxNorm itself: its numpy BLR (`n01_blr.predict`, identical to the PCNtoolkit fork that saved the models), its store reader, and its `--mode apply` run. The app's kernel shares no code with them. It is checked at three levels:

| Level | What is compared | Data | Where it runs |
|---|---|---|---|
| Simulated | the kernel against VoxNorm's fits to simulated data, with every covariate subset, clamped covariates and extreme warps | committed: [`test/reference/synthetic-pcn.json`](../../packages/voxnormweb/test/reference/synthetic-pcn.json) | every `pnpm test` |
| Fixtures | the kernel against VoxNorm on about 1,175 cases per marker from the real store, including shard edges and the worst-conditioned voxels | local only (`validation/make_fixtures.py`) | locally |
| Tier 1 | whole brains, five markers: maps in, z-maps out, against VoxNorm's own `--mode apply` z-maps for the same session | local only (`validation/applyukb_reference.sh`) | locally |

ComBat is checked the same way, value for value, against VoxNorm's own `apply_correction` on a committed reference ([`test/reference/combat/`](../../packages/voxnormweb/test/reference/combat/)).

The browser and the command line are then checked against the kernel: on a generated store in every run of the browser tests, and on tier-1 sessions locally. Their z-maps are the kernel's, byte for byte.

Two choices make this exact match possible. First, scoring one subject the way the browser does: VoxNorm clips the log tissue probabilities to the median ± 4 MAD of the rows it is given, which is a no-op for one row but not for a cohort, so the reference is made one session at a time. Second, the levels: the reference relabels the subject's unknown scanner to the store's most common one, exactly as the app does.

## The raw pipeline: a breakdown, not a gate

The reference is VoxNorm run on the same sessions and **straight to UK Biobank space**, as the app does. VoxNorm can also register through an intermediate ADNI template; that route gives z-maps that differ from the direct route by far more than any tool difference (z r about 0.75), so comparing against it would measure the route, not the app.

[`validation/raw-pipeline/`](../../packages/voxnormweb/validation/raw-pipeline/README.md) runs the pipeline in Node on each session (the same code as in the browser, with Node builds of the tools), scores both sides' maps with the same command line and store, and compares every stage: r, median and 95th percentile |difference|, the bias (mean difference), and Dice for masks. Scoring therefore adds no difference.

To find where a difference comes from, one VoxNorm intermediate at a time is swapped in for the app's on a single session, and the z-maps are scored again. Each row of such an ablation adds one of the app's steps to the row before it.

For scale: VoxNorm against itself, run twice on the same session, agrees at z r 0.98–0.99. A z-score magnifies small differences, because it divides the difference from the expected value by the population's spread. Maps that agree at r 0.96–0.99 can give z-maps at r 0.90.

## Where the differences come from

Largest first, as of the latest run:

1. **The susceptibility field without a reverse phase-encoding image.** VoxNorm synthesizes an undistorted b0 with Synb0-DisCo and runs topup. The app now runs the same network and B-spline PE-polar in place of topup ([#45](https://github.com/CoBrALab/VoxNormWeb/issues/45)). Measured against topup with the real reverse image, its field has the right shape but is weaker, and its z-maps come much closer to the reverse-image route's than SyN-SDC's did. Until the model files are hosted, the app falls back to SyN-SDC, whose field hardly resembles topup's. This is the main open gap.
2. **The field with a reverse image.** B-spline PE-polar matches topup's field closely, but not exactly: a constant offset (absorbed by the registration) and a small residual near the skull base.
3. **Eddy currents and motion.** shoreline is not eddy. Their outlier detection and their alignment between shells differ in detail, and NODDI's ICVF amplifies such differences in voxels next to CSF.
4. **The T1 steps and SynthSeg** match VoxNorm exactly.
5. **The registration and resampling** match VoxNorm when given the same inputs, since greedy-rs gained Greedy's compositive update.

The history of each fix, with the numbers before and after, is in issue [#21](https://github.com/CoBrALab/VoxNormWeb/issues/21).

## Browser against Node

Every step of a browser run gives the Node run's output exactly, except SynthSeg, which runs on the GPU in the browser and on a crop. On a machine without a GPU, the browser tests run SynthSeg at 1.5 mm on software WebGPU, which tests every step but does not give VoxNorm's tissue maps ([#23](https://github.com/CoBrALab/VoxNormWeb/issues/23)).

## Related

- [Results](../results.md): the current numbers.
- [The raw pipeline](raw-pipeline.md): each stage and its tool.
- [Tests and their environment](../reference/test-environment.md): how to run each check.
