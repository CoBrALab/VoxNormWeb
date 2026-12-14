import type { Covariates, Marker } from "../model.js";

/** The ComBat model format this reader takes (VoxNorm c01_apply_combat.py MODEL_FORMAT). */
export const COMBAT_FORMAT: 1;

/** The scan's batch is not one the marker's ComBat model was fit on. */
export class CombatBatchError extends Error {}

export interface NpyArray {
  dtype: string;
  shape: number[];
  data: Float64Array | Uint8Array | string[];
}

/** One .npy array: float64, bool or fixed-width unicode. */
export function readNpy(bytes: Uint8Array, name?: string): NpyArray;
/** The named arrays of an .npz archive; throws when one is missing. */
export function readNpz(bytes: Uint8Array, names: readonly string[], label?: string): Record<string, NpyArray>;

/** One marker's ComBat model (voxnorm combat --mode fit's <marker>.npz). */
export interface CombatModel {
  marker: Marker;
  label: string;
  /** The model's own record: format, marker, batches, bio_names, created, … */
  meta: Record<string, unknown>;
  batches: string[];
  bioNames: string[];
  nVox: number;
  /** batches × nVox, row-major. */
  gammaStar: Float64Array;
  deltaStar: Float64Array;
  valid: Uint8Array;
  grandMean: Float64Array;
  /** bioNames × nVox, row-major. */
  betaBio: Float64Array;
  sigma: Float64Array;
}

export function loadCombatModel(bytes: Uint8Array, options: { marker: Marker; label?: string }): Promise<CombatModel>;
/** The scan's covariates in the prior's bio_names order: age in years, sex 0 female, 1 male. */
export function combatCovariates(bioNames: readonly string[], covariates: Covariates): Float64Array;
/** The map (store voxel order) harmonized with the model, and how many voxels were corrected. Throws CombatBatchError for a batch the model does not know. */
export function harmonize(model: CombatModel, y: Float64Array, options: { batch: string; covariates: Covariates }): { y: Float64Array; corrected: number };
