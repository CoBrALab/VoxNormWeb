import type { Volume } from "./volume.js";

/** A 4×4 matrix from greedy's matrix text, and back. */
export function parseMatrix(text: string): number[][];
export function matrixText(matrix: number[][]): string;
/** The rotation of a 3×3 matrix's polar decomposition (the closest rotation). */
export function polarRotation(matrix: number[][]): number[][];
/** View (UKB orientation) → T1 rigid matrix: the affine's polar rotation, `centre` (a T1 point) kept where the affine puts it. */
export function rigidFromAffine(affine: number[][], centre: [number, number, number]): number[][];
/** The T1's grid at `mm` voxels: same orientation, origin and (rounded) extent. */
export function gridAtSpacing(t1: Pick<Volume, "dims" | "affine">, mm: number): { dims: number[]; affine: number[][] };
/** The view's grids, in UKB orientation around the brain: at the T1's voxel size and at 2 mm. */
export function viewGrids(t1Mask: Volume, rigid: number[][], ukb: Pick<Volume, "affine">): Record<"t1" | "zmap", { dims: number[]; affine: number[][] }>;

export interface NativeOutputs {
  /** View → T1 rigid matrix text. */
  rigid: string;
  view: {
    /** The T1 turned into UKB orientation, at its own voxel size. */
    t1: Volume;
    /** On view.t1's grid: 1 + the flat index of the UKB voxel each voxel maps to, 0 outside. */
    ukbVoxel: Volume;
    /** Marker → z-map on the 2 mm view grid. */
    zmaps: Record<string, Volume>;
    /** Given `csf`: the subject's CSF probability on the 2 mm view grid (linear). */
    csf?: Volume;
    /** Given `csf`, why it could not be resliced (then no `csf`: the viewer cannot hide the CSF). */
    csfError?: string;
  };
  /** Marker → z-map at 2 mm on the T1's orientation and extent. */
  native: { zmaps: Record<string, Volume> };
}

/** A raw run's z-maps back on the subject's T1: the rigid UKB-oriented view and the native-space downloads (issue #29). */
export function nativeOutputs(options: {
  t1: Volume;
  t1Mask: Volume;
  /** UKB → T1 matrix text. */
  affine: string;
  /** register_compositive's inverse field (NIfTI bytes) on the UKB grid. */
  warpInverse: Uint8Array;
  /** A volume on the UKB 2 mm grid. */
  ukb: Volume;
  zmaps: Record<string, Volume>;
  /** The subject's CSF probability on the UKB grid, for the view. */
  csf?: Volume;
  greedy: any;
}): Promise<NativeOutputs>;
