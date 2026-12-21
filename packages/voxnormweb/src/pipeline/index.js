// Raw DWI + T1 → the UK Biobank-space maps that score.js takes, following VoxNorm
// (a01, d01–d05, a02, a03, a05) with the neurodesk tools in place of FSL, ANTs and AMICO.
// Every tool is injected, so the same steps run in Node (validation) and in browser workers.
//
// Known departures from VoxNorm, kept here so the validation report can cite them:
//   - susceptibility field from B-spline PE-polar (reverse-PE b0; a clean-room estimator of topup's
//     model, Andersson et al. 2003), not topup; without a reverse-PE b0, from Synb0-DisCo's network
//     with neurodesk tools around it and B-spline PE-polar in place of topup (neurodesk/webapps#1236),
//     given the N4-corrected, denoised T1 rather than the T1 as acquired (ADR-0004);
//   - in the browser, SynthSeg on a brain-sized crop (cropForSynthseg; CSF r 0.993–0.999 with mri_synthseg);
//     tools may also run SynthSeg at a coarser voxel size (synthsegVoxelSizeMm, for testing on devices
//     with small GPU buffers), which does not reproduce a01's tissue maps;
//   - eddy currents and motion by shoreline (neurodesk/webapps#1172 or later); its mask is BET f=0.6 on the uncorrected first b0;
//   - greedy-rs (neurodesk/webapps#1154 or later) in place of C++ Greedy and antsApplyTransforms:
//     the same registration (a02's NMI rigid; a03's two-channel T1 + FA NCC affine and compositive
//     deformable stages with fixed and moving masks) and ITK's BSpline/Gaussian interpolators; GenericLabel is
//     nearest neighbour.
import { B0_THRESHOLD, firstB0, gradientText, padOddSlices, parseBvals, parseBvecs, parseGradients, peVector, planFits, roundToShells } from "./dwi.js";
import { cropForSynthseg, planSynthsegCrop, SYNTHSEG_BYTES_PER_VOXEL, normalizeT1, reorientToStd } from "./t1.js";
import { centerOfMass, determinant3, frame, gridDifference, readVolume, selectFrames, spacing, voxelCount, withData, writeNifti } from "./volume.js";

export { readVolume, withData, writeNifti } from "./volume.js";
export { nativeOutputs } from "./native.js";
export { fieldFromSynb0 as runSynb0, synb0ProgressLine } from "./synb0.js";

/**
 * The steps in order, with weights for one overall progress fraction: about a tenth of each
 * step's seconds in the browser (one ADNI session; SynthSeg and the field vary with the device
 * and the correction).
 */
export const STEPS = Object.freeze([
  { id: "t1-mask", label: "T1 brain mask (SynthStrip, no CSF)", weight: 5 },
  { id: "t1-n4", label: "T1 bias correction (N4)", weight: 2 },
  { id: "t1-denoise", label: "T1 denoising (Rician)", weight: 33 },
  { id: "t1-segment", label: "Tissue probabilities (SynthSeg)", weight: 10 },
  { id: "dwi-field", label: "Susceptibility field", weight: 5 },
  { id: "dwi-correct", label: "Eddy currents and motion (shoreline)", weight: 5 },
  { id: "dwi-fit", label: "DTI and NODDI fits", weight: 24 },
  { id: "register-fa", label: "FA → T1 (rigid) and the FA channel", weight: 2 },
  { id: "register-ukb", label: "T1 → UK Biobank template", weight: 20 },
  { id: "resample", label: "Maps to UK Biobank space", weight: 4 },
]);

/**
 * A shoreline log line without the elapsed times it starts with, as the log adds its own clock:
 * "[    2.7 s] [    2.1 s] initial alignment done" → "initial alignment done".
 */
export const withoutElapsed = (line) => String(line).replace(/^(\[\s*\d+(\.\d+)?\s*s\]\s*)+/, "");

const MARKER_MAPS = Object.freeze(["FA", "MD", "ICVF", "OD"]);
/**
 * The susceptibility corrections: from a reverse-PE b0 (B-spline PE-polar), from the T1 through a
 * synthetic undistorted b0 (Synb0-DisCo, as VoxNorm's d02 without a reverse scan), or none.
 */
export const CORRECTIONS = Object.freeze(["reverse", "synb0", "none"]);
/**
 * The total readout time (s) when the sidecar gives none. Field estimation divides by the readout
 * time and eddy's acqp multiplies by it again, so any one value used for both gives the same
 * correction (#27); only the field_hz intermediate's units depend on it. Hence no warning.
 */
export const READOUT_TIME = 0.05;
/** The readout time to use: `value` when it is a positive number of seconds, else READOUT_TIME. */
const readoutTime = (value) => (Number.isFinite(value) && value > 0 ? value : READOUT_TIME);
const MATRIX_IDENTITY = "1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1\n";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** greedy's initial-matrix text: identity rotation, translation com(moving) − com(fixed) (nm_greedy.py com_init). */
export function comInit(fixedMask, movingMask) {
  const f = centerOfMass(fixedMask);
  const m = centerOfMass(movingMask);
  const t = [0, 1, 2].map((a) => m[a] - f[a]);
  return `1 0 0 ${t[0]}\n0 1 0 ${t[1]}\n0 0 1 ${t[2]}\n0 0 0 1\n`;
}

const binary = (volume, test) => withData(volume, Float32Array.from(volume.data.subarray(0, voxelCount(volume)), (v) => (test(v) ? 1 : 0)));
const product = (a, b) => withData(a, Float32Array.from(a.data, (v, i) => v * b.data[i]));
const f32 = (volume) => writeNifti(volume);

/** numpy.percentile(|x[mask]|, q) with linear interpolation. */
export function maskedPercentile(values, mask, q) {
  const inside = [];
  for (let i = 0; i < values.length; i++) if (mask[i] > 0.5) inside.push(Math.abs(values[i]));
  if (!inside.length) return 0;
  const sorted = Float64Array.from(inside).sort();
  const position = (q / 100) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.min(lower + 1, sorted.length - 1);
  return sorted[lower] + (position - lower) * (sorted[upper] - sorted[lower]);
}

/**
 * nm_denoise (lib_common.sh): scale to 1000 / p99(|x|) inside `mask`, DenoiseImage Gaussian,
 * scale back.
 */
export async function nmDenoise(volume, mask, denoise) {
  const p99 = maskedPercentile(volume.data, mask.data, 99);
  if (!(p99 > 0)) throw new Error(`nm_denoise: the 99th percentile of |x| in the mask is ${p99}.`);
  const factor = 1000 / p99;
  const scaled = withData(volume, Float32Array.from(volume.data, (v) => v * factor));
  const out = await readVolume(await denoise(f32(scaled), { noiseModel: "Gaussian" }));
  return withData(volume, Float32Array.from(out.data, (v) => v / factor));
}

/**
 * Runs the whole pipeline. Every input is checked before the first tool runs.
 * @param inputs.t1 NIfTI bytes
 * @param inputs.dwi NIfTI bytes; inputs.bval, inputs.bvec FSL text
 * @param inputs.phaseEncodingDirection BIDS code (i, i-, j, j-, k, k-)
 * @param inputs.totalReadoutTime optional, the sidecar's TotalReadoutTime (s); READOUT_TIME without one
 * @param inputs.reverseB0 NIfTI bytes of the reverse-PE image with the series' dimensions and voxel size, for "reverse"
 *   (its first b0 is used, resampled onto the series' grid when its affine differs: reverseFirstB0)
 * @param inputs.reverseBval optional bval text for the reverse image (without it, its frame 0 is taken as the b0)
 * @param inputs.correction required: "reverse" | "synb0" | "none" (CORRECTIONS)
 * @param templates { t1 (1 mm), fa (1 mm), t1_2mm, mask } NIfTI bytes of the UKB templates
 * @param tools the injected tools (see validation/raw-pipeline/node-tools.mjs for one set)
 * @returns { maps: {FA, MD, ICVF, ISOVF, OD, probCSF, probWM, mask} volumes in UKB 2 mm space,
 *   native: { t1, t1Mask, affine, warpInverse }, what nativeOutputs (native.js) takes the z-maps
 *   back to the T1 with, intermediate: named volumes and texts for QC and validation, plan,
 *   reverseResampling (ReverseResampling with a reverse-PE image, else null), timings }
 */
export async function runRawPipeline(options) {
  // Synb0-DisCo runs in the background alongside SynthSeg: when a step fails or the run is
  // cancelled before dwi-field awaits it, this stops it too.
  const background = new AbortController();
  try {
    return await rawPipeline({ ...options, background });
  } catch (error) {
    background.abort(error);
    throw error;
  }
}

async function rawPipeline({ inputs, templates, tools, onStep = () => {}, onLog = () => {}, signal, background }) {
  const timings = {};
  const intermediate = {};
  const step = async (id, work) => {
    signal?.throwIfAborted();
    onStep(id, "start");
    const started = performance.now();
    const result = await work();
    timings[id] = (performance.now() - started) / 1000;
    onStep(id, "done", timings[id]);
    return result;
  };
  const greedy = tools.greedy;

  // --- Inputs: every check before the first tool runs ---
  if (!CORRECTIONS.includes(inputs.correction)) throw new Error(`Susceptibility correction "${inputs.correction}" is not one of ${CORRECTIONS.join(", ")}.`);
  const pe = inputs.phaseEncodingDirection;
  const readout = readoutTime(inputs.totalReadoutTime);
  peVector(pe);
  const raw = await readVolume(inputs.dwi);
  const { bvals, bvecs } = parseGradients(inputs.bval, inputs.bvec, raw.frames);
  const plan = planFits(bvals);
  onLog(`shells: ${plan.shells.map((s) => `b=${s.b}×${s.count}`).join(", ")}; DTI on b=${plan.b0}+${plan.dtiShell}; ${plan.noddiError ?? `NODDI on b=${plan.b0}+${plan.noddiShells.join("+")}`}`);
  const dwi = padOddSlices(raw);
  const b0 = selectFrames(dwi, [firstB0(bvals)]);
  let reverse = null;
  if (inputs.correction === "reverse") {
    if (!inputs.reverseB0) throw new Error("Reverse-PE correction needs the reverse-PE image.");
    reverse = reverseFirstB0(await readVolume(inputs.reverseB0), inputs.reverseBval, raw);
  }

  // --- T1 (a01) ---
  const t1 = reorientToStd(await readVolume(inputs.t1));
  intermediate.t1_reorient = t1;
  const t1Mask = await step("t1-mask", async () => withData(t1, Float32Array.from(await tools.synthstrip(t1))));
  intermediate.t1_mask_nocsf = t1Mask;
  // Tools with a GPU buffer limit (the browser) get SynthSeg's crop: check it fits now, not after
  // the minutes of N4 and denoising. The T1 keeps its grid through them, so the plan holds.
  const synthsegLimit = tools.synthsegMaxVoxels && { maxVoxels: tools.synthsegMaxVoxels, voxelSizeMm: tools.synthsegVoxelSizeMm ?? 1 };
  if (synthsegLimit && !planSynthsegCrop(t1, t1Mask, synthsegLimit)) {
    throw new Error(`The brain is too large for SynthSeg on this device's GPU (${Math.floor((tools.synthsegMaxVoxels * SYNTHSEG_BYTES_PER_VOXEL) / 2 ** 20)} MiB buffers), even cropped. Use a device whose GPU allows larger buffers.`);
  }
  const t1N4 = await step("t1-n4", async () => readVolume(await tools.n4(f32(t1), writeNifti(t1Mask, { type: "uint8" }))));
  intermediate.t1_n4 = t1N4;
  const t1Denoised = await step("t1-denoise", async () => readVolume(await tools.denoise(f32(t1N4), { noiseModel: "Rician" })));
  intermediate.t1_n4_denoise = t1Denoised;
  // Synb0-DisCo on the T1 as preprocessed above (N4 and Rician DenoiseImage) and the series' first b0
  // (d01's b0_main, after padding): its tools make their own brain mask (MindGrab, wider than SynthStrip's
  // no-CSF mask, as the template brain it registers to) and skip their N4. Against VoxNorm's topup route
  // this matches the T1 as given (#45: z r +0.001, 8-9 of 12 sessions higher) in 73 s, not 126 s. It starts
  // now and runs alongside SynthSeg (on the GPU in the browser); the dwi-field step waits for it, and its
  // failure surfaces there, named as Synb0-DisCo's; a failure or cancel before then stops it
  // (runRawPipeline). Its topup step is B-spline PE-polar with the synthetic b0 as an undistorted
  // target (readout 0).
  let synb0 = null;
  if (inputs.correction === "synb0") {
    const started = performance.now();
    const synb0Signal = signal ? AbortSignal.any([signal, background.signal]) : background.signal;
    synb0 = tools
      .fieldFromSynb0({ b0: f32(b0), t1: f32(t1Denoised), phaseEncodingDirection: pe, totalReadoutTime: readout, signal: synb0Signal })
      .then(
        (out) => ({ ...out, seconds: (performance.now() - started) / 1000 }),
        (error) => {
          if (synb0Signal.aborted) throw error;
          throw new Error(`Synb0-DisCo: ${error?.message ?? error}`, { cause: error });
        },
      );
    synb0.catch(() => {}); // handled when dwi-field awaits it
  }
  const t1Norm = normalizeT1(t1Denoised, t1Mask);
  intermediate.t1_norm = t1Norm;
  const tissues = await step("t1-segment", async () => {
    // In the browser SynthSeg's GPU buffer holds a brain-sized crop, not a whole head: tools that
    // set synthsegMaxVoxels get cropForSynthseg's crop, which keeps SynthSeg's grid and rescale.
    let input = t1Denoised;
    if (synthsegLimit) input = cropForSynthseg(t1Denoised, t1Mask, synthsegLimit);
    const posteriors = await tools.synthseg(f32(input));
    // a01: each tissue map resampled linearly onto t1_reorient's grid.
    const out = {};
    for (const [name, key] of [["probGM", "gm"], ["probWM", "wm"], ["probCSF", "csf"]]) {
      const native = await readVolume(posteriors[key]);
      out[name] = await readVolume(greedy.reslice_affine_options(f32(t1), f32(native), MATRIX_IDENTITY, false, 0));
    }
    return out;
  });
  Object.assign(intermediate, { synthseg_probGM: tissues.probGM, synthseg_probWM: tissues.probWM, synthseg_probCSF: tissues.probCSF });

  // --- DWI (d01–d05) ---
  const field = await step("dwi-field", async () => {
    if (inputs.correction === "reverse") {
      // The series' first b0, then the reverse image's: the field is on the series' b0, as topup's on
      // d01's first acqp row. Both images take the one readout time.
      const { resampling } = reverse;
      if (resampling.rotated) onLog(REVERSE_ROTATED_WARNING, "warning");
      else if (resampling.resampled) onLog(`Reverse-PE b0 resampled onto the series' grid (affines ${resampling.offsetMm.toFixed(2)} mm apart)`);
      const pair = new Float32Array(2 * voxelCount(dwi));
      pair.set(b0.data, 0);
      pair.set((await reverseOnSeriesGrid(reverse, raw, dwi, greedy)).data, voxelCount(dwi));
      return withData(dwi, await tools.fieldFromReverse({ pair: f32(withData(dwi, pair, 2)), phaseEncodingDirection: pe, totalReadoutTime: readout }));
    }
    if (inputs.correction === "synb0") {
      const out = await synb0;
      intermediate.synb0_b0 = withData(b0, out.synthetic);
      onLog(`Synb0-DisCo: T1 to template brain Dice ${out.registrationDice.toFixed(3)}; ${Math.round(out.seconds)} s, alongside SynthSeg`);
      if (out.warning) onLog(out.warning);
      return withData(dwi, out.field);
    }
    return null;
  });
  if (field) intermediate.field_hz = field;

  const corrected = await step("dwi-correct", async () => {
    const eddyMask = withData(b0, await tools.bet(b0, 0.6));
    intermediate.eddy_mask = eddyMask;
    const text = gradientText(bvals, bvecs);
    const vector = peVector(pe);
    // acqp in FSL's voxel axes: x reversed when the affine has a positive determinant (dwicorrect's acqpRow).
    if (vector[0] && determinant3(dwi.affine) > 0) vector[0] = -vector[0];
    const files = {
      "dwi.nii": f32(dwi),
      "mask.nii": writeNifti(eddyMask, { type: "uint8" }),
      bvals: encoder.encode(text.bval),
      bvecs: encoder.encode(text.bvec),
      acqp: encoder.encode(`${vector.join(" ")} ${readout}\n`),
      index: encoder.encode(`${bvals.map(() => 1).join(" ")}\n`),
    };
    const args = ["--imain=dwi.nii", "--mask=mask.nii", "--acqp=acqp", "--index=index", "--bvecs=bvecs", "--bvals=bvals", "--out=out",
      "--niter=5", "--fwhm=2", "--flm=quadratic", "--slm=linear", "--ff=5", "--resamp=jac", `--model=${bvals.length - plan.shells[0].count >= 72 ? "shore" : "gp"}`, "--repol", "--ol_type=sw"];
    if (field) {
      // Every field is topup's model (B-spline PE-polar, from the reverse-PE b0 or Synb0-DisCo), which
      // VoxNorm follows with the same eddy. `--peas_pe`: when interspersed b0s anchor 6-DOF head motion
      // across the shells, restricting PEAS to translation along the PE axis avoids cross-contrast MI
      // Z-drift; shoreline falls back to 6-DOF PEAS when b0s are not interspersed or PE polarity varies.
      // Without a field, PEAS stays 6-DOF.
      args.push("--peas_pe");
      files["field.nii"] = f32(field);
      args.push("--field=field.nii");
    }
    const outputs = await tools.shoreline({ files, args });
    const series = await readVolume(outputs["out.nii.gz"] ?? outputs["out.nii"]);
    const rotated = outputs["out.rotated_bvecs"] ? parseBvecs(decoder.decode(outputs["out.rotated_bvecs"]), bvals.length, "shoreline's rotated bvecs") : bvecs;
    return { series, bvecs: rotated, log: outputs["out.log"] ? decoder.decode(outputs["out.log"]) : "" };
  });

  const fits = await step("dwi-fit", async () => {
    // d03: BET f=0.2 on the corrected series' first b0 masks the fits.
    const fitMask = withData(b0, await tools.bet(frame(corrected.series, firstB0(bvals)), 0.2));
    intermediate.fit_mask = fitMask;
    const tensor = await tools.fitDti({ volume: selectFrames(corrected.series, plan.dtiVolumes), bvals: plan.dtiVolumes.map((k) => bvals[k]), bvecs: plan.dtiVolumes.map((k) => corrected.bvecs[k]), mask: fitMask.data });
    const maps = { FA: withData(b0, tensor.FA), MD: withData(b0, tensor.MD) };
    if (plan.noddiVolumes) {
      const rounded = roundToShells(plan.noddiVolumes.map((k) => bvals[k]), [0, ...plan.noddiShells]);
      const noddi = await tools.fitNoddi({ volume: selectFrames(corrected.series, plan.noddiVolumes), bvals: rounded, bvecs: plan.noddiVolumes.map((k) => corrected.bvecs[k]), mask: fitMask.data });
      Object.assign(maps, { ICVF: withData(b0, noddi.ICVF), ISOVF: withData(b0, noddi.ISOVF), OD: withData(b0, noddi.OD) });
    }
    return maps;
  });
  for (const [name, map] of Object.entries(fits)) intermediate[`native_${name}`] = map;

  // --- Registration (a02, a03) ---
  const t1NormBytes = f32(t1Norm);
  const t1MaskBytes = f32(t1Mask);
  const faMask = binary(fits.FA, (v) => v > 1e-12);
  const { rigid, faChannel } = await step("register-fa", async () => {
    const rigid = greedy.register_rigid_masked_wasm(t1NormBytes, f32(fits.FA), t1MaskBytes, "NMI", "100x50x10", false, comInit(t1Mask, faMask));
    return { rigid, faChannel: await faInT1(fits.FA, rigid, t1, t1Mask, tools) };
  });
  intermediate.fa_to_t1 = rigid;
  intermediate.FA_linregT1_nlm_extracted_1mm = faChannel;
  const { affine, warp, warpInverse } = await step("register-ukb", async () => {
    // a03 (nm_greedy_register): T1 and FA channels, weight 1 each; NCC 4x4x4; -gm the UKB mask,
    // -mm the T1 mask; the affine starts from the masks' centres of mass. The deformable stage is
    // Greedy's default compositive update, as a03 runs it (no -sv): greedy-rs's stationary-velocity
    // register_svf gives a different, smoother registration (#21).
    const channels = new greedy.RegistrationChannels();
    try {
      channels.add_channel(1, f32(await readVolume(templates.t1)), t1NormBytes);
      channels.add_channel(1, f32(await readVolume(templates.fa)), f32(faChannel));
      const ukbMask = await readVolume(templates.mask);
      channels.set_fixed_mask(f32(ukbMask));
      channels.set_moving_mask(t1MaskBytes);
      const affine = channels.register_affine(12, "NCC 4x4x4", "100x50x10", false, comInit(ukbMask, t1Mask));
      const result = channels.register_compositive("NCC 4x4x4", "100x70x40", affine, 0);
      try {
        return { affine, warp: result.forward, warpInverse: result.inverse };
      } finally {
        result.free?.();
      }
    } finally {
      channels.free?.();
    }
  });
  intermediate.t1_to_ukb_affine = affine;
  intermediate.t1_to_ukb_warp = warp;
  intermediate.t1_to_ukb_warp_inverse = warpInverse;

  // --- UK Biobank space (a05) ---
  const maps = await step("resample", () => resampleToUkb({ t1, t1Mask, t1Norm, tissues, fits, rigid, affine, warp, templates, tools }));

  return { maps, native: { t1: t1Norm, t1Mask, affine, warpInverse }, intermediate, plan, reverseResampling: reverse?.resampling ?? null, timings, shorelineLog: corrected.log };
}

/**
 * a05: the maps onto the UK Biobank 2 mm grid. The markers go through warp ∘ affine ∘ rigid with
 * BSpline[4], are denoised (nm_denoise, scaled within their own extent there) and masked by their
 * own extent ∩ the T1 brain mask; ISOVF uses the T1 brain mask for both. The tissue maps go
 * through warp ∘ affine with Gaussian[1,2]. Transforms are greedy's: `rigid` T1 →
 * DWI and `affine` UKB → T1 as RAS matrix text, `warp` the UKB-grid displacement field bytes.
 * Exported so the stage can be rerun from saved intermediates.
 */
export async function resampleToUkb({ t1, t1Mask, t1Norm, tissues, fits, rigid, affine, warp, templates, tools }) {
  const greedy = tools.greedy;
  const ukb2 = f32(await readVolume(templates.t1_2mm));
  const t1Grid = f32(t1);
  const viaT1 = async (bytes, interpolation) => readVolume(greedy.reslice_warp_affine_interpolated(ukb2, bytes, warp, affine, null, interpolation, 0));
  const viaDwi = async (bytes, interpolation) => readVolume(greedy.reslice_warp_affine_interpolated(ukb2, bytes, warp, affine, rigid, interpolation, 0));
  const brainUkb = await viaT1(f32(t1Mask), "NN");
  const out = { mask: brainUkb };
  for (const name of ["probCSF", "probWM"]) out[name] = await viaT1(f32(tissues[name]), "GAUSSIAN 1 2");
  // a05's resample_anatomical: BSpline[4] times the T1's own extent.
  out.t1 = product(await viaT1(f32(t1Norm), "BSPLINE 4"), await viaT1(f32(binary(t1Norm, (v) => v > 1e-12)), "NN"));
  for (const name of MARKER_MAPS) {
    if (!fits[name]) continue;
    const own = f32(binary(fits[name], (v) => v > 1e-12));
    const ownUkb = await viaDwi(own, "NN");
    const ownT1 = product(await readVolume(greedy.reslice_affine_interpolated(t1Grid, own, rigid, "NN", 0)), t1Mask);
    const keep = await viaT1(f32(ownT1), "NN");
    const resampled = await viaDwi(f32(fits[name]), "BSPLINE 4");
    out[name] = product(await nmDenoise(resampled, ownUkb, tools.denoise), keep);
  }
  if (fits.ISOVF) {
    const resampled = await viaDwi(f32(fits.ISOVF), "BSPLINE 4");
    out.ISOVF = product(await nmDenoise(resampled, brainUkb, tools.denoise), brainUkb);
  }
  return out;
}

/**
 * a02's FA channel for a03 (FA_linregT1_nlm_extracted_1mm): FA → T1 by the rigid with BSpline[5]
 * onto the T1 at 2 mm (ResampleImage 2x2x2: same origin, size rounded), Gaussian DenoiseImage,
 * times the T1 mask there, then linearly onto the T1's own grid, negatives set to 0, times the mask.
 */
export async function faInT1(fa, rigid, t1, t1Mask, tools) {
  const greedy = tools.greedy;
  const grid2 = { dims: t1.dims.map((n, a) => Math.floor((n * spacing(t1.affine)[a]) / 2 + 0.5)), affine: t1.affine.map((row, r) => (r < 3 ? row.map((v, c) => (c < 3 ? (v / spacing(t1.affine)[c]) * 2 : v)) : [...row])), frames: 1 };
  const t1At2 = f32({ ...grid2, data: new Float32Array(grid2.dims[0] * grid2.dims[1] * grid2.dims[2]) });
  const linreg = await readVolume(greedy.reslice_affine_interpolated(t1At2, f32(fa), rigid, "BSPLINE 5", 0));
  const nlm = await readVolume(await tools.denoise(f32(linreg), { noiseModel: "Gaussian" }));
  const maskAt2 = await readVolume(greedy.reslice_affine_interpolated(t1At2, f32(t1Mask), MATRIX_IDENTITY, "NN", 0));
  const extracted = product(nlm, maskAt2);
  const at1 = await readVolume(greedy.reslice_affine_interpolated(f32(t1), f32(extracted), MATRIX_IDENTITY, "LINEAR", 0));
  return withData(t1, Float32Array.from(at1.data, (v, i) => (v > 0 ? v : 0) * t1Mask.data[i]));
}

/**
 * How far apart two grids may be and still count as one (MRtrix's image.match): 0.01 mm in the
 * affine's translation, 1e-4 in its direction cosines. Voxel sizes must agree within 0.001 mm.
 */
export const GRID_TOLERANCE = Object.freeze({ offsetMm: 0.01, direction: 1e-4, spacingMm: 1e-3 });
/** The log's warning when the reverse-PE image's axes point otherwise than the series' (#46). */
export const REVERSE_ROTATED_WARNING =
  "The reverse-PE image's axes point otherwise than the series': its b0 was resampled onto the series' grid. If they are turned obliquely, its phase encoding no longer runs along one voxel axis, and the field may be less accurate.";

/**
 * Checks the reverse-PE image against the series as read (`raw`) and takes its first b0 (frame 0
 * without a bval text), on its own grid, with how it will reach the series' grid. On the series'
 * grid (GRID_TOLERANCE, MRtrix's tolerances) it is taken voxel for voxel, as VoxNorm's topup stacks
 * the two b0s; off it, reverseOnSeriesGrid resamples it through the two affines first, as MRtrix's
 * dwifslpreproc, sdcflows and QSIPrep do. A field of view the operator moved between the scans
 * shows in the affine, and taken voxel for voxel it reads as head motion (#46).
 *
 * Throws unless it has the series' dimensions (before padding, so an odd-slice series never takes
 * an even-slice image one slice off), valid affines, the series' voxel size, and a bval text, when
 * given, that fits it. Runs no tool: runRawPipeline calls it with the other input checks.
 * @returns { b0, resampling: { resampled, offsetMm, rotated } } with offsetMm the largest
 *   difference in the affines' translations and rotated whether their axes point otherwise
 */
export function reverseFirstB0(reverseRaw, bvalText, raw) {
  if (!reverseRaw.dims.every((d, a) => d === raw.dims[a])) {
    throw new Error(`The reverse-PE image's dimensions (${reverseRaw.dims.join("×")}) differ from the series' (${raw.dims.join("×")}).`);
  }
  const difference = gridDifference(reverseRaw.affine, raw.affine);
  if (!Object.values(difference).every(Number.isFinite)) {
    throw new Error("The reverse-PE image's affine or the series' is not a valid voxel-to-world matrix (a zero or non-finite axis).");
  }
  if (difference.spacingMm > GRID_TOLERANCE.spacingMm) {
    const mm = (v) => spacing(v.affine).map((s) => +s.toFixed(3)).join("×");
    throw new Error(`The reverse-PE image's voxel size (${mm(reverseRaw)} mm) differs from the series' (${mm(raw)} mm).`);
  }
  const bvals = bvalText == null ? null : parseBvals(bvalText, "The reverse-PE image's bval file");
  if (bvals && bvals.length !== reverseRaw.frames) throw new Error(`The reverse-PE image has ${reverseRaw.frames} volumes but its bval file lists ${bvals.length}.`);
  const k = bvals ? firstB0(bvals) : 0;
  if (k < 0) throw new Error(`The reverse-PE image has no volume with b < ${B0_THRESHOLD}.`);
  const rotated = difference.direction > GRID_TOLERANCE.direction;
  const resampled = rotated || difference.offsetMm > GRID_TOLERANCE.offsetMm;
  return { b0: selectFrames(reverseRaw, [k]), resampling: { resampled, offsetMm: difference.offsetMm, rotated } };
}

/**
 * reverseFirstB0's b0 on the padded series' grid (`dwi`): resampled onto the series' grid as read
 * (`raw`) with greedy's cubic B-spline when its resampling says so, then padded as the series is.
 */
export async function reverseOnSeriesGrid({ b0, resampling }, raw, dwi, greedy) {
  let onRaw = b0;
  if (resampling.resampled) {
    const target = withData(raw, new Float32Array(voxelCount(raw)), 1);
    const out = await readVolume(greedy.reslice_affine_interpolated(f32(target), f32(b0), MATRIX_IDENTITY, "BSPLINE 3", 0));
    // A B-spline overshoots at edges; a b0 is never negative (dwifslpreproc's mrcalc -max 0), nor NaN.
    onRaw = withData(target, Float32Array.from(out.data, (v) => (v > 0 ? v : 0)), 1);
  }
  return withData(dwi, padOddSlices(onRaw).data);
}
