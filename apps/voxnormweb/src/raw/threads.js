// How the raw pipeline spends the user's thread budget (Advanced settings → Threads). The steps
// run one after another, so each tool may use the whole budget, within its own limits. The one
// exception, Synb0-DisCo, runs alongside SynthSeg, which is on the GPU (WebGPU), not these threads:
//   SynthStrip   ONNX Runtime's WebAssembly threads, which Synb0-DisCo's five network folds then share
//                (ONNX Runtime fixes its thread count when it first starts)
//   shoreline    rayon threads, at most shoreline's MAX_THREADS (its gain flattens beyond 8)
//   pepolar      B-spline PE-polar's rayon threads, at most its MAX_THREADS (8, as upstream's sdc app),
//                for the reverse-PE field and Synb0-DisCo's
//   greedy       rayon threads, at most 8 as upstream's greedy app (1 runs the single-threaded build);
//                the T1-to-UKB registrations, Synb0-DisCo's and SyN-SDC's
//   denoise      DenoiseImage slabs at once (denoise-slabs.js), one single-threaded module each
//   noddi        NODDI chunk workers: plain workers, so they need no cross-origin isolation
// Every tool but the NODDI workers is WebAssembly linked with threads (shared memory), which needs
// SharedArrayBuffer. Preprocessing needs cross-origin isolation anyway (N4's module always creates
// shared memory, so browserTools refuses to start without it); the native view's greedy gets 1
// thread without it. The DTI fit (niimath dtifit),
// N4, and BET always run on 1 thread (N4: its threaded ITK build gives results that depend on the
// thread count, while one thread matches ANTs byte for byte), as do SyN-SDC's N4 (of the mean b0), field fit and unwarp;
// MindGrab's CPU backend (Synb0-DisCo's T1 mask, SyN-SDC's EPI mask) sizes its own pool from the device.
import { MAX_THREADS as PEPOLAR_MAX_THREADS } from "@neurodesk/pepolar";
import { MAX_THREADS as SHORELINE_MAX_THREADS } from "@neurodesk/shoreline";

/** Upstream's greedy app's pool cap (packages/greedy loadGreedy); the threaded build's memory is capped at 2 GiB. */
const GREEDY_MAX_THREADS = 8;

/**
 * @param {{ threads: number, isolated: boolean }} options the budget (a positive integer) and
 *   whether threaded WebAssembly can run (crossOriginIsolated and SharedArrayBuffer)
 * @returns {{ budget: number, isolated: boolean, synthstrip: number, pepolar: number, shoreline: number,
 *   greedy: number, denoise: number, noddi: number }}
 */
export function threadPlan({ threads, isolated }) {
  const budget = Number.isInteger(threads) && threads >= 1 ? threads : 1;
  const shared = isolated ? budget : 1;
  return {
    budget,
    isolated,
    synthstrip: shared,
    pepolar: Math.min(shared, PEPOLAR_MAX_THREADS),
    shoreline: Math.min(shared, SHORELINE_MAX_THREADS),
    greedy: Math.min(shared, GREEDY_MAX_THREADS),
    denoise: shared,
    noddi: budget,
  };
}

/** The plan as one log line. */
export function describePlan(plan) {
  const parts = [
    `SynthStrip ${plan.synthstrip}`,
    `DenoiseImage slabs ${plan.denoise}`,
    `B-spline PE-polar ${plan.pepolar}`,
    `shoreline ${plan.shoreline}`,
    `NODDI fit workers ${plan.noddi}`,
    `greedy ${plan.greedy}`,
  ];
  return `Threads: ${plan.budget}: ${parts.join(", ")}; N4, BET, the DTI fit, and SyN-SDC's N4, field fit and unwarp use 1`;
}
