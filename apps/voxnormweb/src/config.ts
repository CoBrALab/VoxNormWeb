// DOM-independent app configuration (unit-tested under Node). Input
// interpretation shared with the command line is in @neurodesk/voxnormweb.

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
