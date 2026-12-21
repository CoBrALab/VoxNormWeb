# ADR-0004: Synb0-DisCo gets the preprocessed T1 and runs alongside SynthSeg

- Status: accepted
- Date: 2026-12-21

Without a reverse phase-encoding image, the susceptibility field comes from Synb0-DisCo, through `@neurodesk/sdc`'s port (neurodesk/webapps#1236, issue [#45](https://github.com/CoBrALab/VoxNormWeb/issues/45)). VoxNorm gives its container the T1 as acquired, and the container masks it and runs N4 on it. The app has already run N4 and denoising on the T1 by then. We considered three inputs:

1. **The T1 as acquired, with the port's MindGrab mask and N4.** This is VoxNorm's input, but it repeats an N4 the app has already run, and that N4 is the slowest step of the port.
2. **The N4-corrected, denoised T1, with SynthStrip's no-CSF mask, the app's own.** This needs no second brain mask. But that mask is tighter than the template brain that the port registers the T1 to, and the z-maps agree less with VoxNorm's. Running the port's N4 again lowers the agreement further.
3. **The N4-corrected, denoised T1, with the port's MindGrab mask and its N4 skipped.** The z-maps match those from option 1, and the step takes less time.

We chose option 3. The numbers, against VoxNorm's topup route on 12 sessions run without their reverse image, are in [Results: Which T1 Synb0-DisCo gets](https://github.com/CoBrALab/VoxNormWeb/blob/main/docs/results.md#which-t1-synb0-disco-gets-2026-12-21).

Because the denoised T1 is all it needs, Synb0-DisCo starts after the T1 denoising and runs alongside SynthSeg, and the field step waits for it. In the browser SynthSeg runs on the GPU, so the two do not compete for the CPU thread budget, and most of Synb0-DisCo's time is hidden. If a step fails or the run is cancelled before the field step, Synb0-DisCo is stopped too. The Node validation tools run SynthSeg on the CPU, so there SynthSeg waits for Synb0-DisCo: each tool gets the thread count it was given, and its results do not depend on what runs beside it.

This is a departure from VoxNorm's input, recorded in the pipeline's list of known departures (`packages/voxnormweb/src/pipeline/index.js`). If a later port or model change makes the T1 as acquired give better agreement, run the comparison again before changing the input.
