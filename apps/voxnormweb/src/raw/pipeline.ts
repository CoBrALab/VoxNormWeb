// The page's side of a raw run: resolves the asset and worker URLs the browser tools need, reads
// the UK Biobank templates, and runs the pipeline worker (worker.js). Cancelling terminates the
// worker, and with it every worker it started.
import registrationWorker from "@neurodesk/hmc-registration/worker?worker&url";
import denoiseWorker from "@neurodesk/ants-denoise/worker?worker&url";
import n4Worker from "@neurodesk/sdc/syn/n4-worker?worker&url";
import fieldFit from "@neurodesk/sdc/field-fit.wasm?url";
import fitWorker from "./fit-worker.js?worker&url";
import nativeWorker from "./native-worker.js?worker&url";
import dtifitWorker from "./dtifit-worker.js?worker&url";
import templateT1 from "../../assets/UKB_template_T1.nii.gz?url";
import templateFa from "../../assets/UKB_template_FA.nii.gz?url";
import templateT1_2mm from "../../assets/UKB_template_T1_2mm.nii.gz?url";
import templateMask from "../../assets/UKB_template_mask.nii.gz?url";
import { MARKERS, TISSUE_COVARIATES } from "@neurodesk/voxnormweb";
import { STEPS, type RawInputs, type StepId } from "@neurodesk/voxnormweb/pipeline";
import { synb0ModelUrl } from "./synb0-assets.ts";

export type { RawInputs };

/** The UK Biobank templates the pipeline registers to, by role: build assets (assets/). */
export const TEMPLATE_URLS = Object.freeze({ t1: templateT1, fa: templateFa, t1_2mm: templateT1_2mm, mask: templateMask });
export type TemplateRole = keyof typeof TEMPLATE_URLS;
export type Templates = Record<TemplateRole, Uint8Array>;

export interface RawResult {
  /** UK Biobank-space maps (FA, MD, ICVF, ISOVF, OD, probCSF, probWM, mask, t1) as NIfTI bytes. */
  maps: Record<string, Uint8Array>;
  /** What runNativeWorker takes the z-maps back to the T1 with: the processed T1 and its mask (NIfTI bytes), the UKB → T1 affine text and the inverse warp. */
  native: NativeInputs;
  timings: Record<string, number>;
  /** With ?keepIntermediate: every intermediate (NIfTI bytes, or transform text), for validation. */
  intermediate?: Record<string, Uint8Array | string>;
}

/** The templates the app ships with. */
export async function loadTemplates(signal?: AbortSignal): Promise<Templates> {
  const entries = await Promise.all(Object.entries(TEMPLATE_URLS).map(async ([role, url]) => {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`A UK Biobank template did not load (HTTP ${response.status}).`);
    return [role, new Uint8Array(await response.arrayBuffer())] as const;
  }));
  return Object.fromEntries(entries) as Templates;
}

/** The folder of Synb0-DisCo's model files (synb0-assets.ts). */
const synb0Models = (): string => synb0ModelUrl(location.search, location.href);

/** Where the app serves its staged runtime files (public/), and the Synb0-DisCo files' folder. */
function urls() {
  const base = new URL(import.meta.env.BASE_URL, location.href).href;
  const absolute = (url: string) => new URL(url, location.href).href;
  return {
    n4Module: `${base}n4/n4-bias.mjs`,
    shorelineThreads: `${base}shoreline-wasm/threads/shoreline_wasm.js`,
    shorelineSingle: `${base}shoreline-wasm/single/shoreline_wasm.js`,
    greedyThreads: `${base}greedy-wasm/greedy_rs_wasm.js`,
    pepolarThreads: `${base}pepolar-wasm/threads/pepolar_wasm.js`,
    pepolarSingle: `${base}pepolar-wasm/single/pepolar_wasm.js`,
    bet: `${base}bet/bet.wasm`,
    mindgrab: `${base}mindgrab/`,
    fitWorker: absolute(fitWorker),
    dtifitWorker: absolute(dtifitWorker),
    registrationWorker: absolute(registrationWorker),
    denoiseWorker: absolute(denoiseWorker),
    n4Worker: absolute(n4Worker),
    fieldFit: absolute(fieldFit),
    synb0Models: synb0Models(),
  };
}

/**
 * Settings for testing only, from the page URL: ?synthsegVoxelSize=1.5 runs SynthSeg at a coarser
 * voxel size, for devices whose GPU buffers are too small at 1 mm (software WebGPU on a cluster).
 * The tissue maps then differ from VoxNorm's, so the app never sets it itself.
 * ?keepIntermediate returns every intermediate, which the page saves for comparison with Node.
 */
function testSettings() {
  const params = new URLSearchParams(location.search);
  const size = Number(params.get("synthsegVoxelSize"));
  return { ...(size >= 1 && size <= 3 ? { synthsegVoxelSizeMm: size } : {}), keepIntermediate: params.has("keepIntermediate") };
}

/** The folder of a preprocessed session (?preprocessed=<url>, testing only), or null. */
export function preprocessedFolder(search: string, base: string): string | null {
  const value = new URLSearchParams(search).get("preprocessed");
  return value ? new URL(value.endsWith("/") ? value : `${value}/`, base).href : null;
}

/** The maps a preprocessed folder may hold, as maps_UKB_<name>.nii, as in ?keepIntermediate's zip. */
const PREPROCESSED_MAPS = [...MARKERS, ...TISSUE_COVARIATES];

/**
 * Testing only (?preprocessed=<url>): what a raw run's preprocessing would give, read from a folder
 * in place of running the pipeline, so the scoring, the native view and the display can be tested
 * in seconds on generated data. The folder holds maps_UKB_<name>.nii (a map missing is not
 * scored), native_t1.nii, native_t1_mask.nii, native_affine.mat and native_warp_inverse.nii (what
 * runNativeWorker takes), and ukb_2mm.nii, the maps' grid, in place of the UKB template.
 */
export async function loadPreprocessed(folder: string, signal: AbortSignal): Promise<{ result: RawResult; ukb: Uint8Array }> {
  const read = async (name: string, optional = false): Promise<Uint8Array | null> => {
    const response = await fetch(new URL(name, folder), { signal });
    if (optional && response.status === 404) return null;
    if (!response.ok) throw new Error(`${folder}${name}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };
  const maps: Record<string, Uint8Array> = {};
  for (const name of PREPROCESSED_MAPS) {
    const bytes = await read(`maps_UKB_${name}.nii`, true);
    if (bytes) maps[name] = bytes;
  }
  const [t1, t1Mask, affine, warpInverse, ukb] = await Promise.all(["native_t1.nii", "native_t1_mask.nii", "native_affine.mat", "native_warp_inverse.nii", "ukb_2mm.nii"].map((name) => read(name)));
  return {
    result: { maps, native: { t1: t1!, t1Mask: t1Mask!, affine: new TextDecoder().decode(affine!), warpInverse: warpInverse! }, timings: {} },
    ukb: ukb!,
  };
}

/**
 * Runs the raw pipeline in its worker on at most `threads` CPU threads (see threads.js). onStep
 * gets each step as it starts and ends (with its seconds) and the overall fraction done; onLog a
 * line for the technical log; onProgress a tool's progress line, for the status bar only.
 */
export function runRawWorker({ inputs, templates, threads, signal, onStep, onLog, onProgress }: {
  inputs: RawInputs;
  templates: Templates;
  threads: number;
  signal: AbortSignal;
  onStep: (step: { id: StepId; label: string }, fraction: number, seconds?: number) => void;
  onLog: (line: string) => void;
  onProgress: (line: string) => void;
}): Promise<RawResult> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    const total = STEPS.reduce((sum, step) => sum + step.weight, 0);
    let done = 0;
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(signal.reason ?? new DOMException("Cancelled", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.log !== undefined) return onLog(data.log);
      if (data.progress !== undefined) return onProgress(data.progress);
      if (data.step) {
        const { id, state, seconds } = data.step as { id: StepId; state: string; seconds?: number };
        const step = STEPS.find((entry) => entry.id === id);
        if (state === "done") done += step?.weight ?? 0;
        const label = step?.label ?? id;
        return onStep({ id, label }, done / total, state === "done" ? seconds : undefined);
      }
      finish();
      if (data.error !== undefined) reject(new Error(data.error));
      else resolve(data.result as RawResult);
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || "The pipeline worker failed."));
    };
    worker.postMessage({ urls: urls(), inputs, templates, settings: { ...testSettings(), threads } });
  });
}

export interface NativeInputs {
  t1: Uint8Array;
  t1Mask: Uint8Array;
  affine: string;
  warpInverse: Uint8Array;
}

/** A raw run's z-maps on the subject's T1 (native-worker.js), as NIfTI bytes. */
export interface NativeResult {
  view: {
    /** The T1 turned rigidly into UKB orientation, at its own voxel size. */
    t1: Uint8Array;
    /** On view.t1's grid: 1 + the flat index of the UKB voxel each voxel maps to, 0 outside. */
    ukbVoxel: Uint8Array;
    /** Marker → z-map on a 2 mm grid of the view's extent. */
    zmaps: Record<string, Uint8Array>;
    /** The subject's CSF probability on the z-maps' view grid, which the viewer can hide them by. */
    csf?: Uint8Array;
    /** Why there is no `csf`, if one was given and could not be read or resliced. */
    csfError?: string;
    /** Marker → the share of clamped UKB voxels (CSF or WM) in each voxel of the z-maps' view grid (linear), which the viewer can hide them by. */
    clamped?: Record<string, Uint8Array>;
    /** Why there is no `clamped`, if it was given and could not be resliced. */
    clampedError?: string;
  };
  /** Marker → z-map at 2 mm on the T1's orientation and extent (.nii.gz, z-score intent). */
  native: { zmaps: Record<string, Uint8Array> };
}

/** Takes the scored z-maps (marker → NIfTI bytes on the UKB 2 mm grid) back to the T1 in a worker. */
export function runNativeWorker({ native, ukb, zmaps, csf, clamped, threads, signal }: {
  native: NativeInputs;
  ukb: Uint8Array;
  zmaps: Record<string, Uint8Array>;
  /** The subject's CSF probability on the UKB grid (NIfTI bytes), if there is one: display only. */
  csf?: Uint8Array;
  /** Marker → 1 where its CSF or WM probability was clamped, 0 elsewhere, in the UKB grid's voxel order: display only. */
  clamped?: Record<string, Uint8Array>;
  threads: number;
  signal: AbortSignal;
}): Promise<NativeResult> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL(nativeWorker, location.href), { type: "module" });
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(signal.reason ?? new DOMException("Cancelled", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }) => {
      finish();
      if (data.error !== undefined) reject(new Error(data.error));
      else resolve(data.result as NativeResult);
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || "The native-view worker failed."));
    };
    worker.postMessage({ greedyThreads: urls().greedyThreads, threads, native, ukb, zmaps, csf, clamped });
  });
}
