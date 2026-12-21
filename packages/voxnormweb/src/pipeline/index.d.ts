import type { Volume } from "./volume.js";

export { readVolume, withData, writeNifti } from "./volume.js";
export type { Volume } from "./volume.js";
export { nativeOutputs } from "./native.js";
export type { NativeOutputs } from "./native.js";

export type StepId = "t1-mask" | "t1-n4" | "t1-denoise" | "t1-segment" | "dwi-field" | "dwi-correct" | "dwi-fit" | "register-fa" | "register-ukb" | "resample";
/** The steps in order, with weights (about a tenth of each step's seconds in the browser) for one overall progress fraction. */
export const STEPS: ReadonlyArray<{ id: StepId; label: string; weight: number }>;
/** A shoreline log line without the elapsed times it starts with ("[    2.7 s] done" → "done"). */
export function withoutElapsed(line: string): string;
/** The status line for one of @neurodesk/sdc's correctSynb0 progress events, or null for none. */
export function synb0ProgressLine(event: { stage: string; done?: number; total?: number; line?: string }): string | null;
/**
 * @neurodesk/sdc's correctSynb0 (passed in) on one b0 and the bias-corrected T1, its N4 skipped: the
 * field and synthetic b0 as Tools.fieldFromSynb0 returns them. `runtime` is correctSynb0's, without n4T1.
 */
export function runSynb0(
  correctSynb0: (options: any) => Promise<any>,
  options: { b0: Uint8Array; t1: Uint8Array; phaseEncodingDirection: string; totalReadoutTime: number; assets: Record<string, Uint8Array>; runtime: Record<string, unknown>; signal?: AbortSignal; onProgress?: (line: string) => void },
): Promise<{ field: Float32Array; synthetic: Float32Array; registrationDice: number; warning: string | null }>;
export type Correction = "reverse" | "synb0" | "none";
/** The susceptibility corrections: from a reverse-PE b0 (B-spline PE-polar), from the T1 through a synthetic b0 (Synb0-DisCo), or none. */
export const CORRECTIONS: readonly Correction[];
/** The total readout time (s) when the sidecar gives none: field estimation and eddy both use it, so it does not change the maps. */
export const READOUT_TIME: number;

export interface RawInputs {
  /** NIfTI bytes. */
  t1: Uint8Array;
  /** NIfTI bytes; bval and bvec as FSL text. */
  dwi: Uint8Array;
  bval: string;
  bvec: string;
  /** BIDS code: i, i-, j, j-, k or k-. */
  phaseEncodingDirection: string;
  /** The sidecar's TotalReadoutTime (s); READOUT_TIME when absent or not a positive number. */
  totalReadoutTime?: number;
  correction: Correction;
  /** NIfTI bytes of the reverse-PE image with the series' dimensions, for "reverse" (its first b0 is used). */
  reverseB0?: Uint8Array;
  /** The reverse image's bval text; without it, its frame 0 is taken as the b0. */
  reverseBval?: string;
}

/** NIfTI bytes of the UK Biobank templates. */
export interface RawTemplates {
  t1: Uint8Array;
  fa: Uint8Array;
  t1_2mm: Uint8Array;
  mask: Uint8Array;
}

/**
 * The injected tools. validation/raw-pipeline/node-tools.mjs is the Node set and
 * apps/voxnormweb/src/raw/browser-tools.js the browser set. Images go in and out as NIfTI bytes or
 * voxel arrays, as each signature says.
 */
export interface RawTools {
  /** The greedy-rs WebAssembly module (@neurodesk/greedy): registration and reslicing. */
  greedy: any;
  /** With a GPU buffer limit (the browser): SynthSeg's padded-voxel limit, so the T1 is cropped for it. */
  synthsegMaxVoxels?: number;
  /** SynthSeg's voxel size, for testing on small GPUs only (default 1). */
  synthsegVoxelSizeMm?: number;
  /** The brain mask (no CSF) on the volume's grid. */
  synthstrip(volume: Volume): Promise<ArrayLike<number>>;
  n4(image: Uint8Array, weight: Uint8Array): Promise<Uint8Array>;
  denoise(image: Uint8Array, options: { noiseModel: "Rician" | "Gaussian" }): Promise<Uint8Array>;
  /** P(GM), P(WM) and P(CSF) as NIfTI bytes on SynthSeg's grid. */
  synthseg(image: Uint8Array): Promise<{ gm: Uint8Array; wm: Uint8Array; csf: Uint8Array }>;
  bet(volume: Volume, fractionalIntensity: number): Promise<Float32Array>;
  /**
   * B-spline PE-polar; the field in Hz on the series' grid. `pair` is a two-frame NIfTI: the series' b0,
   * then the reverse image's b0; `phaseEncodingDirection` is the series' (the reverse image has the opposite).
   */
  fieldFromReverse(options: { pair: Uint8Array; phaseEncodingDirection: string; totalReadoutTime: number }): Promise<Float32Array>;
  /**
   * Synb0-DisCo (neurodesk/webapps#1236): a synthetic undistorted b0 from `t1` (the T1 already N4-corrected
   * and denoised: the tool makes its own MindGrab mask and skips its N4) and `b0` (a 3D NIfTI on the series' grid), then B-spline PE-polar between the two.
   * Returns the field in Hz and the synthetic b0 on the series' grid, the Dice of the T1 brain with the
   * template's brain after the MNI registration, and a warning when that Dice is low (else null).
   */
  fieldFromSynb0(options: { b0: Uint8Array; t1: Uint8Array; phaseEncodingDirection: string; totalReadoutTime: number; signal?: AbortSignal }): Promise<{ field: Float32Array; synthetic: Float32Array; registrationDice: number; warning: string | null }>;
  shoreline(options: { files: Record<string, Uint8Array | string>; args: string[] }): Promise<any>;
  fitDti(options: { volume: Volume; bvals: number[]; bvecs: number[][]; mask: Float32Array }): Promise<{ FA: Float32Array; MD: Float32Array }>;
  fitNoddi(options: { volume: Volume; bvals: number[]; bvecs: number[][]; mask: Float32Array }): Promise<{ ICVF: Float32Array; ISOVF: Float32Array; OD: Float32Array }>;
}

export type UkbMapName = "FA" | "MD" | "ICVF" | "ISOVF" | "OD" | "probCSF" | "probWM" | "mask" | "t1";

export interface RawResult {
  /** UK Biobank 2 mm maps (ICVF, ISOVF and OD only with NODDI's shells). */
  maps: Partial<Record<UkbMapName, Volume>>;
  /** What nativeOutputs takes the z-maps back to the T1 with: the processed T1, its brain mask, the UKB → T1 affine text and the inverse warp bytes. */
  native: { t1: Volume; t1Mask: Volume; affine: string; warpInverse: Uint8Array };
  /** Named volumes, NIfTI bytes and transform texts, for QC and validation. */
  intermediate: Record<string, Volume | Uint8Array | string>;
  plan: unknown;
  /** With a reverse-PE image, whether its b0 was resampled onto the series' grid (reverseFirstB0); else null. */
  reverseResampling: ReverseResampling | null;
  /** Seconds per step. */
  timings: Partial<Record<StepId, number>>;
  shorelineLog: unknown;
}

/** Runs the whole pipeline. Every input is checked before the first tool runs. */
export function runRawPipeline(options: {
  inputs: RawInputs;
  templates: RawTemplates;
  tools: RawTools;
  onStep?: (id: StepId, state: "start" | "done", seconds?: number) => void;
  /** A line for the technical log; level "warning" for what the user should know about the result. */
  onLog?: (line: string, level?: LogLevel) => void;
  signal?: AbortSignal;
}): Promise<RawResult>;

/** greedy's initial-matrix text: identity rotation, translation com(moving) − com(fixed). */
export function comInit(fixedMask: Volume, movingMask: Volume): string;
/** numpy.percentile(|x[mask]|, q) with linear interpolation. */
export function maskedPercentile(values: ArrayLike<number>, mask: ArrayLike<number>, q: number): number;
/** nm_denoise: scale to 1000 / p99(|x|) in the mask, DenoiseImage Gaussian, scale back. */
export function nmDenoise(volume: Volume, mask: Volume, denoise: RawTools["denoise"]): Promise<Volume>;
export function resampleToUkb(options: Record<string, unknown>): Promise<Partial<Record<UkbMapName, Volume>>>;
export function faInT1(fa: Volume, rigid: string, t1: Volume, t1Mask: Volume, tools: RawTools): Promise<Volume>;
/** A technical log line's level: "warning" for what the user should know about the result. */
export type LogLevel = "info" | "warning";
/** How the reverse-PE b0 reaches the series' grid: resampled through the affines, or taken voxel for voxel. */
export interface ReverseResampling {
  resampled: boolean;
  /** The largest difference in the two affines' translations (mm). */
  offsetMm: number;
  /** Whether the two affines' axes point otherwise (the log then warns). */
  rotated: boolean;
}
/** The tolerances under which two grids count as one (MRtrix's image.match), and the voxel-size tolerance. */
export const GRID_TOLERANCE: Readonly<{ offsetMm: number; direction: number; spacingMm: number }>;
export const REVERSE_ROTATED_WARNING: string;
/**
 * Checks the reverse-PE image against the series as read (`raw`): its dimensions, valid affines,
 * its voxel size and its bval text. Returns its first b0 on its own grid and how it will reach the
 * series' grid (voxel for voxel, or resampled through the affines). Runs no tool.
 */
export function reverseFirstB0(reverseRaw: Volume, bvalText: string | undefined, raw: Volume): { b0: Volume; resampling: ReverseResampling };
/** reverseFirstB0's b0 on the padded series' (`dwi`) grid: resampled first (cubic B-spline) when its resampling says so. */
export function reverseOnSeriesGrid(reverse: { b0: Volume; resampling: ReverseResampling }, raw: Volume, dwi: Volume, greedy: RawTools["greedy"]): Promise<Volume>;
