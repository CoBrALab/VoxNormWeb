// DOM-independent app configuration (unit-tested under Node). Input
// interpretation shared with the command line is in @neurodesk/voxnormweb.
import { covariateBit } from "@neurodesk/voxnormweb";

export const APP = Object.freeze({
  id: "voxnormweb",
  title: "VoxNormWeb",
});

/**
 * Public, pinned model store. null until the UK Biobank-derived parameters are
 * cleared for redistribution; users then provide a store URL or local folder.
 */
export const DEFAULT_STORE_URL: string | null = null;

/** z-map display range (symmetric, saturating), as in the proc_nm figures; the default of the viewer's ±|z| box. */
export const Z_DISPLAY_LIMIT = 3;
/** Bounds of a user-set display limit. */
export const Z_LIMIT_RANGE = Object.freeze({ min: 0.5, max: 20 });

/**
 * The technical log's line for a raw-pipeline step as it starts, or null for none. Each step is
 * logged by its label, except the DWI correction: one line when the susceptibility field starts
 * (naming the field only when there is one), none when shoreline starts.
 */
export function stepLogLine(id: string, label: string, correction: string): string | null {
  if (id === "dwi-correct") return null;
  if (id === "dwi-field") return `DWI correction (${correction === "none" ? "" : "susceptibility field, "}eddy currents, outliers)`;
  return label;
}

/** The subject's CSF probability above which the viewer hides a voxel's z (issue #33). Display only. */
export const CSF_HIDE_THRESHOLD = 0.5;

/**
 * The voxels the viewer shows with the CSF hidden: scored (`valid`), and where the subject's CSF
 * probability (`csf`, in the same voxel order) is not above CSF_HIDE_THRESHOLD. A voxel with no
 * CSF value (not a number) stays shown.
 */
export function outsideCsf(valid: ArrayLike<number>, csf: ArrayLike<number>): Uint8Array {
  return Uint8Array.from({ length: valid.length }, (_, v) => (valid[v] && !(csf[v] > CSF_HIDE_THRESHOLD) ? 1 : 0));
}

/** The kernel's `outside` bits of the tissue covariates (CSF or WM): what the viewer's Hide clamped box hides (issue #39). Age is left out. */
export const TISSUE_CLAMP_BITS = covariateBit("probCSF") | covariateBit("probWM");

/**
 * The voxels the viewer's Hide clamped box hides: 1 where a voxel is `shown` and the kernel clamped its CSF or WM
 * probability (`outside`, covariateBit bits, in the same voxel order), else 0. Display only.
 */
export function tissueClamped(shown: ArrayLike<number>, outside: ArrayLike<number>): Uint8Array {
  return Uint8Array.from({ length: shown.length }, (_, v) => (shown[v] && outside[v] & TISSUE_CLAMP_BITS ? 1 : 0));
}

/** The readout's words for a voxel's `outside` bits: which tissue covariates were clamped there, or "" for none. */
export function clampedText(bits: number): string {
  const names = [["probCSF", "CSF"], ["probWM", "WM"]].filter(([name]) => bits & covariateBit(name as "probCSF" | "probWM")).map(([, label]) => label);
  return names.length ? `${names.join(" and ")} clamped` : "";
}

/**
 * The clamped bits on a raw run's 2 mm view grid (`header`: nx, ny and its raw affine), for the
 * Hide clamped box: at each scored (`valid`) voxel's centre, the bits `at` gives for that world
 * position (mm), those of the UKB voxel there as the readout reads them; 0 elsewhere.
 */
export function outsideOnView(header: { nx: number; ny: number; affine: ArrayLike<ArrayLike<number>> }, valid: ArrayLike<number>, at: (mm: number[]) => number): Uint8Array {
  const { nx, ny, affine } = header;
  const out = new Uint8Array(valid.length);
  for (let i = 0; i < valid.length; i++) {
    if (!valid[i]) continue;
    const p = [i % nx, Math.floor(i / nx) % ny, Math.floor(i / (nx * ny))];
    out[i] = at([0, 1, 2].map((r) => affine[r][0] * p[0] + affine[r][1] * p[1] + affine[r][2] * p[2] + affine[r][3]));
  }
  return out;
}

/** The default thread budget for raw-data preprocessing (at most what the device reports). */
export const DEFAULT_THREADS = 8;

/** The Threads box's default: DEFAULT_THREADS, or fewer when the device reports fewer. */
export function defaultThreads(hardware: number): number {
  return Math.min(DEFAULT_THREADS, Number.isInteger(hardware) && hardware >= 1 ? hardware : 1);
}

/**
 * A thread budget for raw-data preprocessing (Advanced settings → Threads): a whole number from 1
 * to the threads the device reports, or null. An empty box means the default (defaultThreads).
 */
export function parseThreads(text: string, hardware: number): number | null {
  const most = Number.isInteger(hardware) && hardware >= 1 ? hardware : 1;
  if (text.trim() === "") return defaultThreads(most);
  const value = Number(text.trim());
  return Number.isInteger(value) && value >= 1 && value <= most ? value : null;
}

/** A display limit (|z| where the colour saturates) from the viewer's box, or null unless within Z_LIMIT_RANGE. */
export function parseZLimit(text: string): number | null {
  const value = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(value) && value >= Z_LIMIT_RANGE.min && value <= Z_LIMIT_RANGE.max ? value : null;
}
