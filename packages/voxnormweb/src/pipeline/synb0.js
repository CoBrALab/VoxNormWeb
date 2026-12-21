// Synb0-DisCo's field (neurodesk/webapps#1236): @neurodesk/sdc's correctSynb0 on one b0 and the T1
// already N4-corrected and denoised, for the web app's tools and the Node validation tools alike.
// Each passes its own runtime (MindGrab, greedy, pepolar, ONNX inference, gzip); this skips its N4.
import { readVolume } from "./volume.js";

/**
 * The status line for one correctSynb0 progress event, or null for none: the network's folds by
 * count, B-spline PE-polar's levels, every other stage by name (its own counter is 0 of 1).
 */
export function synb0ProgressLine({ stage, done, total, line }) {
  if (line) {
    const level = /^level (\d+)\/(\d+)/.exec(line);
    return level ? `Synb0-DisCo: field, level ${level[1]} of ${level[2]}` : null;
  }
  if (stage === "network" && total) return `Synb0-DisCo: network, fold ${done + 1} of ${total}`;
  return `Synb0-DisCo: ${stage}`;
}

/**
 * @param correctSynb0 @neurodesk/sdc's (src/synb0/pipeline.js)
 * @param options.b0 NIfTI bytes of one b0 volume; options.t1 NIfTI bytes of the bias-corrected T1
 * @param options.assets the Synb0-DisCo files by name; options.runtime its tools, without n4T1
 * @param options.onProgress gets each synb0ProgressLine that is not null
 * @returns { field (Hz, on the b0's grid), synthetic (the undistorted b0), registrationDice, warning }
 */
export async function fieldFromSynb0(correctSynb0, { b0, t1, phaseEncodingDirection, totalReadoutTime, assets, runtime, signal, onProgress = () => {} }) {
  const result = await correctSynb0({
    dwi: b0, bval: "0\n", bvec: "0\n0\n0\n", sidecar: null, fileName: "dwi.nii", t1w: t1,
    phaseEncodingDirection, totalReadoutTime, assets, signal,
    runtime: { ...runtime, n4T1: async (image) => image }, // the T1 is already bias-corrected (index.js)
    onProgress: (event) => {
      const line = synb0ProgressLine(event);
      if (line !== null) onProgress(line);
    },
  });
  const read = async (name) => (await readVolume(result.files[result.names[name]])).data;
  return { field: await read("field"), synthetic: await read("synthetic"), registrationDice: result.qc.registrationDice, warning: result.qc.warning };
}
