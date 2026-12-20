// The raw pipeline's tools in the browser: the same set as the Node validation tools
// (packages/voxnormweb/validation/raw-pipeline/node-tools.mjs), built from each neurodesk
// package's browser entry. They run inside the pipeline worker (worker.js); the tools that need
// more threads start their own workers, as many as threads.js gives them from the user's budget.
// `urls` holds the asset and worker URLs the page resolves (see pipeline.ts), because some are
// staged in public/ and others are bundled.
import * as ort from "onnxruntime-web/webgpu";
import ortWasm from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";
import ortModule from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url";
import { fetchModel } from "@neurodesk/webapp-components/worker";
import { runSynthstrip } from "@neurodesk/synthstrip";
import { createBrowserSession as createStripSession } from "@neurodesk/synthstrip/browser";
import { SYNTHSTRIP_NOCSF_MODEL } from "@neurodesk/synthstrip/model";
import { runBet } from "@neurodesk/brain-extraction/bet";
import { betRuntime } from "@neurodesk/brain-extraction/bet-runtime";
import { createN4 } from "@neurodesk/n4";
import { loadSynthseg, runSynthseg } from "@neurodesk/synthseg";
import { createBrowserSession as createSegSession } from "@neurodesk/synthseg/browser";
import synthsegManifest from "@neurodesk/synthseg/manifest";
import synthsegWasm from "@neurodesk/synthseg/wasm?url";
import { acqparamsText, loadPepolar, runPepolar } from "@neurodesk/pepolar";
import { correctSusceptibility } from "@neurodesk/sdc/syn";
import { correctSynb0 } from "@neurodesk/sdc/synb0";
import { browserRuntime as synRuntime } from "@neurodesk/sdc/syn/browser";
import { brainMask } from "@neurodesk/runtime-support/mindgrab";
import { loadShoreline, runShoreline } from "@neurodesk/shoreline";
import { loadNoddi } from "@neurodesk/noddi";
import noddiWasm from "@neurodesk/noddi/wasm?url";
import { fitVolume } from "@neurodesk/noddi/fit-pool";
import * as greedySingle from "@neurodesk/greedy/wasm-single";
import * as greedyModule from "@neurodesk/greedy";
import { createGreedyRunner } from "@neurodesk/voxnormweb/pipeline/greedy-runner";
import { a01N4Arguments, SYNTHSEG_OPTIONS } from "@neurodesk/voxnormweb/pipeline/settings";
import { SYNTHSEG_BYTES_PER_VOXEL, SYNTHSEG_MAX_VOXELS } from "@neurodesk/voxnormweb/pipeline/t1";
import { readVolume, withoutElapsed, writeNifti } from "@neurodesk/voxnormweb/pipeline";
import { describePlan, threadPlan } from "./threads.js";
import { denoiseInSlabs } from "./denoise-slabs.js";
import { SYNB0_ASSETS } from "./synb0-assets.ts";

/** The opposite BIDS phase-encoding direction: the reverse-PE b0, the pair's second frame. */
const opposite = (direction) => (direction.endsWith("-") ? direction.slice(0, -1) : `${direction}-`);

const fetchBytes = async (url, what) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${what} did not load (HTTP ${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
};

/** Posts one message to a new module worker and resolves with its reply ({ error } rejects). */
function runWorkerOnce(url, message) {
  const worker = new Worker(url, { type: "module" });
  return new Promise((resolve, reject) => {
    worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message || "A worker failed.")); };
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data?.error !== undefined) reject(new Error(data.error));
      else resolve(data);
    };
    worker.postMessage(message);
  });
}

/** gzip in the browser, for the derivatives correctSynb0 writes (only the field and synthetic b0 are read back). */
const gzip = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());

/** Runs dtifit-worker.js on one selection of volumes and resolves with its tensor maps. */
function runDtifitWorker(url, message) {
  const worker = new Worker(url, { type: "module" });
  return new Promise((resolve, reject) => {
    worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message || "A worker failed.")); };
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.type === "error") reject(new Error(data.message));
      else resolve(data.tensor);
    };
    worker.postMessage(message);
  });
}

/**
 * The most voxels SynthSeg can take on this device: its largest GPU buffer must fit both SynthSeg's
 * 2 GiB limit and the adapter's (software adapters such as SwiftShader allow 1 GiB). Throws when
 * the browser has no WebGPU, so a run stops before its first step rather than at SynthSeg.
 */
async function synthsegMaxVoxels() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("Raw data needs WebGPU for SynthSeg, which this browser or device does not offer.");
  const { maxBufferSize, maxStorageBufferBindingSize } = adapter.limits;
  return Math.min(SYNTHSEG_MAX_VOXELS, Math.floor(Math.min(maxBufferSize, maxStorageBufferBindingSize) / SYNTHSEG_BYTES_PER_VOXEL));
}

/**
 * @param urls { n4Module, shorelineThreads, shorelineSingle, greedyThreads, pepolarThreads, pepolarSingle, bet, mindgrab, fitWorker,
 *   dtifitWorker, registrationWorker, denoiseWorker, n4Worker, fieldFit } absolute URLs; synb0Models, the folder of the
 *   Synb0-DisCo files (synb0-assets.ts), or null while they are not hosted
 * @param threads the thread budget (Advanced settings), spent as threads.js plans
 * @param onLog a line for the technical log
 * @param onProgress a line of a tool's progress (B-spline PE-polar, shoreline, SyN-SDC, Synb0-DisCo), for the status bar only
 */
export async function browserTools({ urls, threads = 1, synthsegVoxelSizeMm = 1, onLog = () => {}, onProgress = () => {} }) {
  const maxVoxels = await synthsegMaxVoxels();
  if (synthsegVoxelSizeMm !== 1) onLog(`SynthSeg at ${synthsegVoxelSizeMm} mm (testing setting): the tissue maps will not match VoxNorm's`);
  const isolated = self.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";
  // N4's Emscripten module always creates shared memory, even on one thread (webapps#1068).
  if (!isolated) throw new Error("Preprocessing needs a cross-origin isolated page (N4's WebAssembly uses shared memory). Reload the page; if this persists, the browser is blocking the page's isolation service worker.");
  const plan = threadPlan({ threads, isolated });
  onLog(describePlan(plan));
  // The threaded build's thread pool lives as long as this worker; one thread runs the
  // single-threaded build, which gives the same bytes (greedy's reductions do not depend on threads).
  const greedy = plan.greedy > 1
    ? await greedyModule.loadGreedy(urls.greedyThreads, plan.greedy)
    : await greedySingle.default().then(() => greedySingle);
  const { default: createN4Module } = await import(/* @vite-ignore */ urls.n4Module);
  const n4 = await createN4({ createModule: createN4Module, buildArguments: a01N4Arguments, onLog });
  const denoiseOnce = (image, noiseModel) => new Promise((resolve, reject) => {
    const worker = new Worker(urls.denoiseWorker, { type: "module" });
    worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message || "The denoise worker failed.")); };
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error !== undefined) reject(new Error(`DenoiseImage: ${data.error}`));
      else resolve(data.output);
    };
    worker.postMessage({ id: 1, image, noiseModel, shrinkFactor: 1, patchRadius: 1, searchRadius: 2 });
  });
  const noddiApi = await loadNoddi(fetch(noddiWasm));
  let bet = null;
  let shoreline = null;
  let pepolar = null;

  // noddi takes bvecs as three rows (x, y, z), one value per volume.
  const fitInput = ({ volume, bvals, bvecs }) => {
    const rows = [0, 1, 2].map((axis) => bvecs.map((v) => v[axis]));
    return {
      buffer: writeNifti(volume).buffer,
      data: volume.data,
      dims: volume.dims,
      voxels: volume.dims[0] * volume.dims[1] * volume.dims[2],
      bvals: [...bvals],
      bvecs: rows,
      table: noddiApi.describe(bvals, rows),
    };
  };
  const spawnFit = () => new Worker(urls.fitWorker, { type: "module" });
  const binaryMask = (mask) => Uint8Array.from(mask, (v) => (v > 0 ? 1 : 0));

  return {
    greedy,
    synthsegMaxVoxels: maxVoxels,
    synthsegVoxelSizeMm,
    async synthstrip(volume) {
      ort.env.wasm.wasmPaths = { wasm: ortWasm, mjs: ortModule };
      ort.env.wasm.numThreads = plan.synthstrip;
      const asset = SYNTHSTRIP_NOCSF_MODEL;
      const result = await runSynthstrip({
        volume: { dims: volume.dims, affine: volume.affine, data: volume.data },
        loadModel: async () => ({ bytes: await fetchModel({ url: asset.url, integrity: { bytes: asset.bytes, sha256: asset.sha256 } }), hash: asset.sha256 }),
        // Layer by layer in slabs: one whole-graph session outgrows the 4 GB WebAssembly heap.
        createSession: (bytes, dims) => createStripSession(bytes, dims, ort, { asset }),
        Tensor: ort.Tensor,
      });
      return result.mask.data;
    },
    async n4(image, mask) {
      return (await n4.correct({ image, weight: mask })).corrected;
    },
    // In z-slabs, up to plan.denoise at once: the one-thread result, faster (denoise-slabs.js).
    async denoise(image, { noiseModel }) {
      return denoiseInSlabs(image, { noiseModel }, { parts: plan.denoise, denoise: (bytes) => denoiseOnce(bytes, noiseModel) });
    },
    async synthseg(image) {
      const model = synthsegManifest.assets.find((entry) => /\.onnx$/.test(entry.filename));
      const wasm = await loadSynthseg(fetch(synthsegWasm));
      const { tissues } = await runSynthseg({
        buffer: image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength),
        options: { ...SYNTHSEG_OPTIONS, voxelSizeMm: synthsegVoxelSizeMm },
        wasm,
        loadModel: async () => ({
          bytes: await fetchModel({ url: `${synthsegManifest.base_url}${model.filename}`, integrity: { bytes: model.bytes, sha256: model.sha256 } }),
          hash: model.sha256,
        }),
        createSession: createSegSession,
      });
      return { gm: new Uint8Array(tissues.gm), wm: new Uint8Array(tissues.wm), csf: new Uint8Array(tissues.csf) };
    },
    async bet(volume, fractionalIntensity) {
      bet ??= betRuntime(await WebAssembly.compile(await fetchBytes(urls.bet, "The BET runtime")));
      const result = runBet({ volume: { dims: volume.dims, affine: volume.affine, data: volume.data }, runtime: bet, fractionalIntensity });
      return Float32Array.from(result.mask.data);
    },
    // B-spline PE-polar with its defaults, as the sdc app; the field in Hz on the series' b0. Its
    // threaded build runs in this worker with plan.pepolar threads (rayon), or the single-threaded
    // build with one; both give the same field (its sums run in a fixed order).
    async fieldFromReverse({ pair, phaseEncodingDirection, totalReadoutTime }) {
      pepolar ??= await loadPepolar({ threadsUrl: urls.pepolarThreads, singleUrl: urls.pepolarSingle, threads: plan.pepolar });
      const out = runPepolar({
        api: pepolar.api,
        image: pair,
        acqparams: acqparamsText([{ direction: phaseEncodingDirection, readout: totalReadoutTime, volumes: 1 }, { direction: opposite(phaseEncodingDirection), readout: totalReadoutTime, volumes: 1 }]),
        onLog: (line) => {
          const level = /^level (\d+)\/(\d+): knots/.exec(line);
          if (level) onProgress(`B-spline PE-polar: level ${level[1]} of ${level[2]}`);
        },
      });
      return (await readVolume(out.field)).data;
    },
    // SyN-SDC with the T1; the field in Hz on the series' grid. The EPI mask is MindGrab's, as in Node.
    // Greedy runs the registrations (@neurodesk/sdc's registration: "greedy", webapps#1058), with no
    // distortion prior. Two of browserRuntime's hooks are replaced:
    // - greedy: browserRuntime runs each call in a single-threaded worker; here the calls run in this
    //   worker on the `greedy` above, as the T1-to-UKB registrations do: the threaded build with
    //   plan.greedy threads, or the single-threaded build when plan.greedy is 1. Both give the same bytes.
    //   Cancelling a run terminates this whole worker (pipeline.ts), which ends a call in progress.
    // - denoise: the T1 comes already N4-corrected and denoised (pipeline index.js), so SyN-SDC masks
    //   and clips it without denoising it again.
    // The N4 of the mean b0 (the EPI reference), the field fit and the unwarp stay single-threaded (no
    // threaded builds). browserRuntime still requires the registration (ANTs) and denoise worker URLs,
    // which these replacements leave unused.
    async fieldFromT1({ dwi, bval, bvec, t1, t1Mask, phaseEncodingDirection, totalReadoutTime }) {
      const mindgrab = async (bytes, { signal }) => (await brainMask(bytes, { assetPath: urls.mindgrab, backend: "cpu", signal })).mask;
      const runtime = {
        ...(await synRuntime({
          registrationWorker: urls.registrationWorker,
          denoiseWorker: urls.denoiseWorker,
          n4Worker: urls.n4Worker,
          n4Kernel: { module: urls.n4Module },
          fieldFit: urls.fieldFit,
          mindgrab,
        })),
        greedy: createGreedyRunner(greedyModule, greedy),
        denoise: async (image) => image,
      };
      const result = await correctSusceptibility({
        dwi, bval, bvec, sidecar: null, fileName: "dwi.nii", t1w: t1, t1wMask: t1Mask, registration: "greedy",
        phaseEncodingDirection, totalReadoutTime, runtime,
        onProgress: (event) => event?.stage && onProgress(`SyN-SDC: ${event.stage}`),
      });
      return (await readVolume(result.files[result.names.field])).data;
    },
    // Synb0-DisCo (neurodesk/webapps#1236): @neurodesk/sdc's correctSynb0 on the series' first b0 and the
    // T1 as given, with this worker's tools in place of the sdc app's single-threaded workers:
    // - greedy: the `greedy` above (threaded with plan.greedy threads, or the single-threaded build), as
    //   SyN-SDC's calls; both give the same bytes;
    // - pepolar: B-spline PE-polar in this worker, threaded with plan.pepolar threads (the same field as
    //   the single-threaded build), with the synthetic b0 as an undistorted target (readout 0);
    // - the five folds: ONNX Runtime Web's WebAssembly backend in this worker, one session at a time, on
    //   the threads SynthStrip set (ONNX Runtime fixes its thread count when it first starts);
    // - N4 (default settings, weighted by MindGrab's mask): the sdc package's N4 worker, single-threaded.
    // The files are fetched once, checked against their SHA-256 and kept in the browser's cache.
    async fieldFromSynb0({ b0, t1, phaseEncodingDirection, totalReadoutTime }) {
      if (!urls.synb0Models) throw new Error("Synb0-DisCo's model files are not hosted yet: choose SyN-SDC, or give the folder that holds them.");
      const assets = {};
      for (const [name, integrity] of Object.entries(SYNB0_ASSETS)) {
        onProgress(`Synb0-DisCo: loading ${name}`);
        assets[name] = new Uint8Array(await fetchModel({ url: new URL(name, urls.synb0Models).href, integrity }));
      }
      ort.env.wasm.wasmPaths = { wasm: ortWasm, mjs: ortModule };
      const runtime = {
        mindgrab: async (bytes, { signal }) => (await brainMask(bytes, { assetPath: urls.mindgrab, backend: "cpu", signal })).mask,
        n4T1: async (image, weight) => (await runWorkerOnce(urls.n4Worker, { image, weight, kernel: { module: urls.n4Module }, profile: "default" })).output,
        greedy: createGreedyRunner(greedyModule, greedy),
        async pepolar({ image, acqparams, options }, { onLog: log } = {}) {
          pepolar ??= await loadPepolar({ threadsUrl: urls.pepolarThreads, singleUrl: urls.pepolarSingle, threads: plan.pepolar });
          return runPepolar({ api: pepolar.api, image, acqparams, options, onLog: log });
        },
        async infer({ model, input, shape }) {
          const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
          try {
            const outputs = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, shape) });
            return Float32Array.from(outputs[session.outputNames[0]].data);
          } finally {
            await session.release();
          }
        },
        gzip,
      };
      const result = await correctSynb0({
        dwi: b0, bval: "0\n", bvec: "0\n0\n0\n", sidecar: null, fileName: "dwi.nii", t1w: t1,
        phaseEncodingDirection, totalReadoutTime, assets, runtime,
        onProgress: ({ stage, done, total, line }) => {
          const level = line && /^level (\d+)\/(\d+)/.exec(line);
          if (level) onProgress(`Synb0-DisCo: field, level ${level[1]} of ${level[2]}`);
          else if (!line) onProgress(`Synb0-DisCo: ${stage}${total ? ` ${done + (stage === "network" ? 1 : 0)} of ${total}` : ""}`);
        },
      });
      const read = async (name) => (await readVolume(result.files[result.names[name]])).data;
      return { field: await read("field"), synthetic: await read("synthetic"), registrationDice: result.qc.registrationDice, warning: result.qc.warning };
    },
    async shoreline({ files, args }) {
      shoreline ??= await loadShoreline({ threadsUrl: urls.shorelineThreads, singleUrl: urls.shorelineSingle, threads: plan.shoreline });
      return runShoreline({ api: shoreline.api, files, args, onLog: (line) => onProgress(withoutElapsed(line)) });
    },
    // One niimath dtifit worker: without NODDI, fitVolume returns before its chunk workers.
    async fitDti({ volume, bvals, bvecs, mask }) {
      const maps = await fitVolume({
        input: fitInput({ volume, bvals, bvecs }), mask: binaryMask(mask), tensorFit: "niimath-dtifit", noddi: false,
        dtifit: (selected) => runDtifitWorker(urls.dtifitWorker, selected),
      });
      return { FA: maps.tensor.FA, MD: maps.tensor.MD };
    },
    async fitNoddi({ volume, bvals, bvecs, mask }) {
      // VoxNorm runs AMICO 2.x, whose DTI fibre-direction fit defaults to dipy OLS rather than 1.5.4's WLS.
      const maps = await fitVolume({
        input: fitInput({ volume, bvals, bvecs }), mask: binaryMask(mask), tensorFit: "ols", directionFit: "ols", noddi: true, method: "amico", spawn: spawnFit, workers: plan.noddi,
      });
      return { ICVF: maps.noddi.ICVF, ISOVF: maps.noddi.ISOVF, OD: maps.noddi.OD };
    },
  };
}
