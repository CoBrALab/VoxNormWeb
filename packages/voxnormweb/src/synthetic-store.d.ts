import type { Marker, MarkerBlock, MarkerModel, TissueCovariate } from "./model.js";

/** A model with random parameters on a small grid, shaped like VoxNorm's SynthSeg design (not fitted to anything). */
export interface SyntheticModel {
  shape: [number, number, number];
  mask: Uint8Array;
  ijk: Int32Array;
  nVox: number;
  /** Store voxel index → world mm, row-major 4×4. */
  affine: number[];
  markers: Marker[];
  /** Per marker: the store's rows (MarkerBlock without start/stop), plus gamma and beCounts. */
  params: Record<string, Omit<MarkerBlock, "start" | "stop"> & { gamma: Float64Array; beCounts: Int32Array }>;
}

export const SYNTHETIC_MARKERS: Marker[];
export const SYNTHETIC_FAMILY: string;
export const SYNTHETIC_COVARIATES: string[];
export const SYNTHETIC_LEVEL_COLUMNS: string[];
export const SHARD_VOXELS: number;
export const CHUNK_VOXELS: number;

/** A float32 NIfTI-1 image in memory. dims [nx, ny, nz]; affine 4 rows; data indexed x-fastest. */
export function makeNifti(dims: readonly number[], affine: readonly (readonly number[])[], data: ArrayLike<number>, options?: { voxOffset?: number }): Uint8Array;
/** Deterministic PRNG (mulberry32) and a normal sampler. */
export function random(seed: number): { uniform(): number; normal(): number };
export function syntheticModel(options?: { shape?: [number, number, number]; seed?: number; markers?: Marker[] }): SyntheticModel;
/** Write the model as an nmzarr store folder, sharded and compressed like the real store; returns the folder. */
export function writeSyntheticStore(dir: string, model: SyntheticModel, options?: { whole?: string[] }): Promise<string>;
/** A map of one marker on the model's grid, written in one of three layouts, with its values in store voxel order. */
export function syntheticMap(model: SyntheticModel, marker: Marker, seed?: number, layout?: "ras" | "minc" | "las"): { bytes: Uint8Array; y: Float64Array };
/** probCSF and probWM maps on the model's grid (a few 0, a few slightly negative), with their values in store voxel order. */
export function syntheticTissue(model: SyntheticModel, seed?: number, layout?: "ras" | "minc" | "las"): Record<TissueCovariate, { bytes: Uint8Array; p: Float64Array }>;
/** A raw run's native-view inputs for an identity registration over the model's box (the app's ?preprocessed testing folder): NIfTI bytes, the affine as text. */
export function syntheticNative(model: SyntheticModel): { t1: Uint8Array; t1Mask: Uint8Array; affine: string; warpInverse: Uint8Array; ukb: Uint8Array };
/** Store voxel at a world position (mm) of the model's grid, or -1. */
export function storeVoxelAt(model: SyntheticModel, mm: readonly [number, number, number]): number;
/** The store's models of one marker as the store reader gives them, in one block. */
export function syntheticParams(model: SyntheticModel, marker: Marker): MarkerModel;
/** One .npy array (format 1.0, C order): "<f8", "|b1" or "<U<n>". */
export function npyBytes(data: ArrayLike<number> | readonly string[], shape: readonly number[], dtype: string): Uint8Array;
/** An .npz archive, deflated as np.savez_compressed writes it. */
export function npzBytes(arrays: Record<string, { data: ArrayLike<number> | readonly string[]; shape: readonly number[]; dtype: string }>): Uint8Array;
/** A ComBat model (<marker>.npz) of one marker on the model's grid, with random batch effects. */
export function syntheticCombatModel(model: SyntheticModel, marker: Marker, options?: { batches?: string[]; seed?: number; format?: number; metaMarker?: string }): Uint8Array;
/** Write <marker>.npz for each marker into `dir`; returns the folder. */
export function writeSyntheticCombat(dir: string, model: SyntheticModel, markers: readonly Marker[], options?: { batches?: string[]; seed?: number; format?: number; metaMarker?: string }): Promise<string>;
