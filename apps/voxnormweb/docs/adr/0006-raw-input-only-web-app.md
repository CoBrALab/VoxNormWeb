# ADR-0006: The web app takes raw DWI and T1 only; UKB-space maps are scored on the command line

- Status: accepted
- Date: 2026-12-21

The web app offered two input routes: **Raw DWI and T1** (full preprocessing, scoring, and resampling z-maps back to the subject's T1) and **Maps in UK Biobank space** (upload already-preprocessed UKB-space maps and tissue probabilities, score them, and download UKB-space z-maps and out-of-range masks). The `@neurodesk/voxnormweb` command line also scores UKB-space maps. We considered:

1. **Keep both modes in the web app.** Users with UKB-space maps can score them in the browser without installing Node. But the app then carries two input panels, two output sets (native-space z-maps plus processed T1 versus UKB-space z-maps plus out-of-range masks), two viewer coordinates, and an automation contract tied to maps mode rather than the primary clinical/research workflow.
2. **Remove maps mode from the web app; keep it on the command line.** One input route in the browser (raw DWI and T1) and one output space (native space). Fast browser tests and upstream's offline check exercise the same raw route through a testing-only URL parameter (`?preprocessed=<url>`) that reads preprocessing outputs from a folder with an identity registration (`syntheticNative`), skipping the long preprocessing worker while still running scoring, native-space resampling, the viewer, and downloads.

We chose option 2 ([#53](https://github.com/CoBrALab/VoxNormWeb/issues/53)).

## Consequences

- The web app has no mode switcher, maps panel, example menu, background image uploader, or out-of-range mask downloads. Its automation operation (`zmap`) takes raw session files by role.
- Users who already have maps in UK Biobank space score them with the `voxnormweb` command line (`packages/voxnormweb`).
- Because the sole remaining route runs SynthSeg on WebGPU, the app requires WebGPU in the upstream registry (`hardware: webgpu-required`).
- Fast browser tests (`e2e/synthetic.spec.js`, `e2e/combat.spec.js`, `test/offline.mjs`) pass `?preprocessed=<url>` (documented in [Set threads and testing settings](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/how-to/set-threads-and-testing-settings.md)) so they stay fast and deterministic without keeping a second UI mode alive for testing.
