// The native-view worker: after scoring, takes a raw run's z-maps back to the subject's T1 with
// greedy (nativeOutputs, @neurodesk/voxnormweb/pipeline), off the page.
//   in:  { greedyThreads, threads, native: { t1, t1Mask, affine, warpInverse }, ukb, zmaps, csf }
//        greedy's threaded build URL; the thread budget; runRawPipeline's native result (volumes as
//        NIfTI bytes); the UKB 2 mm template (NIfTI bytes); marker → z-map NIfTI bytes; the CSF
//        probability on the UKB grid (NIfTI bytes)
//   out: { result: { view: { t1, ukbVoxel, zmaps, csf }, native: { zmaps } } } (uncompressed NIfTI
//        bytes; native z-maps gzipped and marked as z-scores) or { error }
import { gzipSync } from "fflate";
import { nativeOutputs, readVolume, writeNifti } from "@neurodesk/voxnormweb/pipeline";
import * as greedySingle from "@neurodesk/greedy/wasm-single";
import { loadGreedy } from "@neurodesk/greedy";
import { threadPlan } from "./threads.js";

self.onmessage = async ({ data: { greedyThreads, threads, native, ukb, zmaps, csf } }) => {
  try {
    const isolated = self.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";
    const plan = threadPlan({ threads, isolated });
    const greedy = plan.greedy > 1 ? await loadGreedy(greedyThreads, plan.greedy) : await greedySingle.default().then(() => greedySingle);
    const volumes = {};
    for (const [marker, bytes] of Object.entries(zmaps)) volumes[marker] = await readVolume(bytes);
    const out = await nativeOutputs({
      t1: await readVolume(native.t1),
      t1Mask: await readVolume(native.t1Mask),
      affine: native.affine,
      warpInverse: native.warpInverse,
      ukb: await readVolume(ukb),
      zmaps: volumes,
      csf: await readVolume(csf),
      greedy,
    });
    const each = (record, write) => Object.fromEntries(Object.entries(record).map(([name, volume]) => [name, write(volume)]));
    const result = {
      view: { t1: writeNifti(out.view.t1), ukbVoxel: writeNifti(out.view.ukbVoxel), zmaps: each(out.view.zmaps, (v) => writeNifti(v)), csf: writeNifti(out.view.csf) },
      native: { zmaps: each(out.native.zmaps, (v) => gzipSync(writeNifti(v, { zscore: true }), { level: 6 })) },
    };
    const buffers = [result.view.t1, result.view.ukbVoxel, result.view.csf, ...Object.values(result.view.zmaps), ...Object.values(result.native.zmaps)].map((bytes) => bytes.buffer);
    self.postMessage({ result }, buffers);
  } catch (error) {
    self.postMessage({ error: error?.message ?? String(error) });
  }
};
