// The pipeline worker: builds the browser tools (browser-tools.js) and runs the raw pipeline
// (@neurodesk/voxnormweb/pipeline) off the page. The page cancels by terminating it.
//   in:  { urls, inputs, templates, settings }  asset URLs; runRawPipeline's inputs and template
//        bytes; settings.threads, the thread budget; settings.synthsegVoxelSizeMm and
//        settings.keepIntermediate (testing only)
//   out: { step: { id, state, seconds } }, { log, level } (technical log) and { progress } (status bar
//        only: the tools' progress lines) while it runs,
//        then { result: { maps, native, timings, plan, reverseResampling, intermediate? } } (volumes as NIfTI bytes,
//        transforms as text; native: what native-worker.js takes the z-maps back to the T1 with)
//        or { error }
import { runRawPipeline, writeNifti } from "@neurodesk/voxnormweb/pipeline";
import { browserTools } from "./browser-tools.js";

self.onmessage = async ({ data: { urls, inputs, templates, settings = {} } }) => {
  const onLog = (line, level = "info") => self.postMessage({ log: String(line), level });
  const onProgress = (line) => self.postMessage({ progress: String(line) });
  try {
    const tools = await browserTools({ urls, threads: settings.threads, synthsegVoxelSizeMm: settings.synthsegVoxelSizeMm, onLog, onProgress });
    const result = await runRawPipeline({
      inputs,
      templates,
      tools,
      onLog,
      onStep: (id, state, seconds) => self.postMessage({ step: { id, state, seconds } }),
    });
    const nifti = (volumes) => Object.fromEntries(Object.entries(volumes).map(([name, value]) => [name, typeof value === "string" || value instanceof Uint8Array ? value : writeNifti(value)]));
    const maps = nifti(result.maps);
    const native = { ...result.native, t1: writeNifti(result.native.t1), t1Mask: writeNifti(result.native.t1Mask) };
    const intermediate = settings.keepIntermediate ? nifti(result.intermediate) : undefined;
    // The inverse warp is also an intermediate: it is copied, not transferred.
    const buffers = [...Object.values(maps), native.t1, native.t1Mask, ...Object.values(intermediate ?? {})].filter((v) => v instanceof Uint8Array && v !== result.native.warpInverse).map((bytes) => bytes.buffer);
    self.postMessage({ result: { maps, native, timings: result.timings, plan: result.plan, reverseResampling: result.reverseResampling, intermediate } }, [...new Set(buffers)]);
  } catch (error) {
    self.postMessage({ error: error?.message ?? String(error) });
  }
};
