# ADR-0005: SyN-SDC is removed; without a reverse image the field comes from Synb0-DisCo only

- Status: accepted
- Date: 2026-12-21

Without a reverse phase-encoding image, the app offered two corrections from the T1: SyN-SDC, a registration of the mean b0 to the T1 along the phase-encoding axis with greedy and no distortion prior ([#36](https://github.com/CoBrALab/VoxNormWeb/pull/36), [#37](https://github.com/CoBrALab/VoxNormWeb/pull/37)), and Synb0-DisCo, the network VoxNorm uses, followed by B-spline PE-polar ([#45](https://github.com/CoBrALab/VoxNormWeb/issues/45)). Synb0-DisCo became the default when it was added. We considered:

1. **Keep both, with Synb0-DisCo as the default.** SyN-SDC stays as a fallback, for example if Synb0-DisCo's model files cannot be downloaded. But it is a second route to test, document and keep in step with the sdc package, with its own workers and settings, and a choice that gives worse z-maps.
2. **Remove SyN-SDC.** One route without a reverse image, the one VoxNorm follows.

We chose option 2. On the 12 sessions run without their reverse image and scored against VoxNorm's topup route, Synb0-DisCo's z-maps agreed with VoxNorm's better than SyN-SDC's in every session and for every marker (see [Results: Without a reverse image](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/results.md#without-a-reverse-image-synb0-disco-against-voxnorms-topup-route-2026-12-20)). Closed issue #45 left this decision open: keep SyN-SDC as a fallback, or remove it if Synb0-DisCo wins on every session.

## Consequences

- The corrections are `reverse`, `synb0` and `none`. A run that asks for `syn` is refused before the first tool runs.
- The app no longer loads SyN-SDC's workers (the ANTs registration, the sdc package's N4 worker and the field fit) or depends on `@neurodesk/hmc-registration`.
- Without a reverse image, a run needs Synb0-DisCo's model files (about 400 MB, downloaded once and kept in the browser's cache). If they cannot be fetched, the only choice left is **None**.
- The dated SyN-SDC measurements stay in the results page as the record.
- If SyN-SDC were needed again, the sdc package still provides it; bring it back by reverting this change, and compare it against Synb0-DisCo on the same sessions first.
