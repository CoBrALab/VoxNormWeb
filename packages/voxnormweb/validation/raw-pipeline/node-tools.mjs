// The raw pipeline's tools in Node, from the vendored neurodesk/webapps packages
// (vendor/webapps, installed there). For validation runs only: the web app builds the same
// tools on Web Workers. Models come from each package's own cache (downloadModels()).
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { createGreedyRunner } from "../../src/pipeline/greedy-runner.js";
import { runSynb0, withoutElapsed } from "../../src/pipeline/index.js";
import { a01N4Arguments } from "../../src/pipeline/settings.js";

/** The opposite BIDS phase-encoding direction: the reverse-PE b0, the pair's second frame. */
const opposite = (direction) => (direction.endsWith("-") ? direction.slice(0, -1) : `${direction}-`);

const VENDOR = new URL("../../../../vendor/webapps/packages/", import.meta.url);
const pkg = (path) => new URL(path, VENDOR);
const load = (path) => import(pkg(path).href);
/** A directory given in the environment, as a file: URL ending in "/" (relative paths and any characters). */
const dirUrl = (dir) => pathToFileURL(`${resolve(dir)}/`).href;

export { a01N4Arguments };

export async function nodeTools({ threads = availableParallelism(), onLog = () => {} } = {}) {
  const ort = await import(pkg("synthstrip/node_modules/onnxruntime-node/dist/index.js").href).catch(() => load("brain-extraction/node_modules/onnxruntime-node/dist/index.js"));
  const { runSynthstrip } = await load("synthstrip/src/index.js");
  const { SYNTHSTRIP_NOCSF_MODEL } = await load("synthstrip/src/model.js");
  const brainExtraction = await load("brain-extraction/src/node.js");
  const { runBet } = await load("brain-extraction/src/bet.js");
  const { betRuntime } = await load("brain-extraction/src/bet-runtime.js");
  const { createN4 } = await load("n4/src/index.js");
  const { default: createN4Module } = await load("n4/wasm/n4-bias.mjs");
  const { loadDenoise } = await load("ants-denoise/src/node.js");
  // SYNTHSEG_DIR: another synthseg package (e.g. a locally patched copy).
  const synthsegDir = process.env.SYNTHSEG_DIR ? dirUrl(process.env.SYNTHSEG_DIR) : pkg("synthseg/").href;
  const synthseg = await import(new URL("src/node.js", synthsegDir).href);
  const { outputNames } = await import(new URL("src/results.js", synthsegDir).href);
  // B-spline PE-polar's single-threaded build: wasm-bindgen-rayon's thread pool needs Web Workers.
  // Its sums run in a fixed order, so the field is the browser's threaded result.
  const pepolarGlue = await load("pepolar/wasm/single/pepolar_wasm.js");
  const { acqparamsText, runPepolar } = await load("pepolar/src/index.js");
  const shorelineGlue = await load("shoreline/wasm/single/shoreline_wasm.js");
  const { runShoreline } = await load("shoreline/src/index.js");
  const { fitVolume } = await load("noddi/src/fit-pool.js");
  const { fitDtifit } = await load("noddi/src/dtifit.js");
  const { loadNoddi } = await load("noddi/src/wasm.js");
  const { runNiimath } = await load("dwi2trx/src/node-runner.js");
  // GREEDY_DIR: another greedy package (e.g. a neurodesk/webapps checkout newer than the vendored tag),
  // for the T1 and FA registrations and SyN-SDC alike.
  const greedyDir = process.env.GREEDY_DIR ? dirUrl(process.env.GREEDY_DIR) : null;
  const { loadGreedySingleThread } = await import(new URL("src/single.js", greedyDir ?? pkg("greedy/")).href);
  const { readVolume, writeNifti } = await import("../../src/pipeline/volume.js");

  const nocsfModel = await readFile(join(brainExtraction.defaultCacheDir(), SYNTHSTRIP_NOCSF_MODEL.filename));
  const bet = betRuntime(await WebAssembly.compile(await readFile(pkg("brain-extraction/wasm/bet.wasm"))));
  const n4 = await createN4({ createModule: createN4Module, wasmBinary: await readFile(pkg("n4/wasm/n4-bias.wasm")), buildArguments: a01N4Arguments, onLog });
  let denoiser = await loadDenoise({ onLog });
  pepolarGlue.initSync({ module: await readFile(pkg("pepolar/wasm/single/pepolar_wasm_bg.wasm")) });
  shorelineGlue.initSync({ module: await readFile(pkg("shoreline/wasm/single/shoreline_wasm_bg.wasm")) });
  const noddiApi = await loadNoddi(await readFile(pkg("noddi/src/noddi.wasm")));
  /** Settles when the Synb0-DisCo run the pipeline started alongside SynthSeg ends (fieldFromSynb0). */
  let synb0Running = Promise.resolve();
  const greedy = await loadGreedySingleThread();

  const spawn = () => {
    const thread = new Worker(pkg("noddi/src/node-worker.js"));
    const worker = { postMessage: (m, t) => thread.postMessage(m, t), terminate: () => thread.terminate(), onmessage: null, onerror: null };
    thread.on("message", (data) => worker.onmessage?.({ data }));
    thread.on("error", (error) => worker.onerror?.({ message: error.message }));
    return worker;
  };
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

  return {
    greedy,
    // SYNTHSEG_MAX_VOXELS: crop for SynthSeg as the browser must (e.g. 7456540, its 2 GiB buffer).
    ...(process.env.SYNTHSEG_MAX_VOXELS ? { synthsegMaxVoxels: Number(process.env.SYNTHSEG_MAX_VOXELS) } : {}),
    async synthstrip(volume) {
      const sessionOptions = { executionProviders: ["cpu"], graphOptimizationLevel: "all", intraOpNumThreads: threads, interOpNumThreads: 1, enableCpuMemArena: false };
      const result = await runSynthstrip({
        volume: { dims: volume.dims, affine: volume.affine, data: volume.data },
        loadModel: async () => ({ bytes: nocsfModel, hash: SYNTHSTRIP_NOCSF_MODEL.sha256 }),
        createSession: (bytes) => ort.InferenceSession.create(bytes, sessionOptions),
        Tensor: ort.Tensor,
      });
      return result.mask.data;
    },
    async n4(image, mask) {
      return (await n4.correct({ image, weight: mask })).corrected;
    },
    async denoise(image, { noiseModel }) {
      try {
        return await denoiser.denoise({ image, noiseModel });
      } catch (error) {
        denoiser = await loadDenoise({ onLog });
        throw error;
      }
    },
    async synthseg(image) {
      await synb0Running; // not on the CPU threads Synb0-DisCo is using
      const dir = await mkdtemp(join(tmpdir(), "nm-synthseg-"));
      try {
        const input = join(dir, "t1.nii");
        await writeFile(input, image);
        // a01 runs mri_synthseg without --fast: flip averaging and topology postprocessing ("default"; the
        // package defaults to "fast"). An MRI input, whatever its sign. SYNTHSEG_MODE overrides, for experiments.
        await synthseg.segment({ input, output: join(dir, "out"), mode: process.env.SYNTHSEG_MODE ?? "default", ct: false, threads, onProgress: () => {} });
        const names = outputNames("t1.nii");
        const out = {};
        for (const tissue of ["gm", "wm", "csf"]) out[tissue] = await readFile(join(dir, "out", names[tissue]));
        return out;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    async bet(volume, fractionalIntensity) {
      const result = runBet({ volume: { dims: volume.dims, affine: volume.affine, data: volume.data }, runtime: bet, fractionalIntensity });
      return Float32Array.from(result.mask.data);
    },
    // B-spline PE-polar with its defaults, as the sdc app: the field in Hz on the series' b0.
    async fieldFromReverse({ pair, phaseEncodingDirection, totalReadoutTime }) {
      const out = runPepolar({
        api: pepolarGlue,
        image: pair,
        acqparams: acqparamsText([{ direction: phaseEncodingDirection, readout: totalReadoutTime, volumes: 1 }, { direction: opposite(phaseEncodingDirection), readout: totalReadoutTime, volumes: 1 }]),
      });
      return (await readVolume(out.field)).data;
    },
    // SyN-SDC (sdcflows' fieldmap-less correction) with the T1; the field in Hz on the series' grid.
    // SDC_DIR: another sdc package (e.g. a webapps branch); SDC_REGISTRATION: 'greedy' (default, as the
    // app) or 'ants' (sdcflows' registrations, with the distortion prior).
    async fieldFromT1({ dwi, bval, bvec, t1, t1Mask, phaseEncodingDirection, totalReadoutTime }) {
      const sdcDir = process.env.SDC_DIR ? dirUrl(process.env.SDC_DIR) : pkg("sdc/").href;
      const sdcLoad = (path) => import(new URL(path, sdcDir).href);
      const syn = await sdcLoad("src/syn/node.js");
      const { correctSusceptibility, REGISTRATIONS } = await sdcLoad("src/syn/pipeline.js");
      const { outputNames: sdcNames } = await sdcLoad("src/syn/outputs.js");
      const registration = process.env.SDC_REGISTRATION || "greedy";
      // An sdc from before neurodesk/webapps#1058 has only the ANTs route: say so rather than fail later.
      if (!(REGISTRATIONS ?? ["ants"]).includes(registration)) {
        throw new Error(`The sdc package at ${sdcDir} has no '${registration}' SyN-SDC registration; set SDC_REGISTRATION=ants or point SDC_DIR at an sdc with it.`);
      }
      if (registration === "ants") await syn.downloadPrior();
      const runtime = await syn.nodeRuntime({ workers: Math.min(threads, 8) });
      // The T1 comes already N4-corrected and denoised (pipeline index.js): as in the app, SyN-SDC's
      // anatomical DenoiseImage passes it through, for both registrations, so greedy and ants differ
      // only in the backend (README, "SyN-SDC's T1").
      runtime.denoise = async (image) => image;
      // With GREEDY_DIR, run SyN-SDC's greedy calls on that build too (in this thread, one at a time,
      // as the sdc runtime's own threads do), not on the greedy the sdc package resolves.
      if (greedyDir && registration === "greedy") runtime.greedy = createGreedyRunner(await import(new URL("src/index.js", greedyDir).href), greedy);
      const result = await correctSusceptibility({
        dwi, bval, bvec, sidecar: null, fileName: "dwi.nii", t1w: t1, t1wMask: t1Mask, registration,
        ...(registration === "ants" ? { prior: await syn.readPrior(syn.defaultPriorDirectory()) } : {}),
        phaseEncodingDirection, totalReadoutTime,
        runtime,
        // The sdc package reports { stage, done?, total? }: log each stage once, and its count when done.
        onProgress: ({ stage, done, total }) => (!total || done === total) && onLog(`SyN-SDC: ${stage}${total ? ` ${done}/${total}` : ""}`),
      });
      const field = await readVolume(result.files[sdcNames("dwi.nii").field]);
      return field.data;
    },
    // Synb0-DisCo (neurodesk/webapps#1236) on one b0 and the T1 already N4-corrected and denoised: the sdc
    // package's own Node runtime (MindGrab, greedy in worker threads, onnxruntime-node on `threads`,
    // single-threaded B-spline PE-polar) with its N4 skipped, as the app does. The model files come from
    // SYNB0_DIR (else the sdc package's cache), downloaded there when missing. The pipeline starts it
    // alongside SynthSeg, which in Node runs on the same CPU threads: synthseg waits for it (synb0Running),
    // so the two never share the thread budget and each tool's result stays that of `threads` threads.
    async fieldFromSynb0({ b0, t1, phaseEncodingDirection, totalReadoutTime, signal }) {
      const work = (async () => {
        const sdcDir = process.env.SDC_DIR ? dirUrl(process.env.SDC_DIR) : pkg("sdc/").href;
        const { correctSynb0 } = await import(new URL("src/synb0/pipeline.js", sdcDir).href);
        const synb0 = await import(new URL("src/synb0/node.js", sdcDir).href);
        const assets = await synb0.readAssets({ directory: process.env.SYNB0_DIR || synb0.defaultAssetDirectory() });
        const runtime = await synb0.nodeRuntime({ threads: Math.min(threads, 8) });
        let last = "";
        const onProgress = (line) => {
          // one line per stage and fold, not per B-spline PE-polar level
          const stage = line.replace(/, level .*/, "");
          if (stage !== last) onLog((last = stage));
        };
        return runSynb0(correctSynb0, { b0, t1, phaseEncodingDirection, totalReadoutTime, assets, runtime, signal, onProgress });
      })();
      synb0Running = work.catch(() => {});
      return work;
    },
    async shoreline({ files, args }) {
      return runShoreline({ api: shorelineGlue, files, args, onLog: (line) => onLog(withoutElapsed(line)) });
    },
    async fitDti({ volume, bvals, bvecs, mask }) {
      const maps = await fitVolume({ input: fitInput({ volume, bvals, bvecs }), mask: Uint8Array.from(mask, (v) => (v > 0 ? 1 : 0)), tensorFit: "niimath-dtifit", noddi: false, dtifit: (selected) => fitDtifit(runNiimath, selected), spawn, workers: threads });
      return { FA: maps.tensor.FA, MD: maps.tensor.MD };
    },
    async fitNoddi({ volume, bvals, bvecs, mask }) {
      // VoxNorm runs AMICO 2.x, whose DTI fibre-direction fit defaults to dipy OLS rather than 1.5.4's WLS.
      const maps = await fitVolume({ input: fitInput({ volume, bvals, bvecs }), mask: Uint8Array.from(mask, (v) => (v > 0 ? 1 : 0)), tensorFit: "ols", directionFit: "ols", noddi: true, method: "amico", spawn, workers: threads });
      return { ICVF: maps.noddi.ICVF, ISOVF: maps.noddi.ISOVF, OD: maps.noddi.OD };
    },
  };
}
