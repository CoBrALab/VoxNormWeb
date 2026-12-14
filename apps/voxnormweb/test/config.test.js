import assert from "node:assert/strict";
import test from "node:test";
import { APP, CSF_HIDE_THRESHOLD, DEFAULT_THREADS, defaultThreads, outsideCsf, parseThreads, parseZLimit, stepLogLine } from "../src/config.ts";
import { STEPS } from "@neurodesk/voxnormweb/pipeline";

test("the log has one line per raw step as it starts, and one for the whole DWI correction", () => {
  const lines = (correction) => STEPS.map(({ id, label }) => stepLogLine(id, label, correction)).filter((line) => line !== null);
  assert.deepEqual(lines("reverse"), [
    "T1 brain mask (SynthStrip, no CSF)",
    "T1 bias correction (N4)",
    "T1 denoising (Rician)",
    "Tissue probabilities (SynthSeg)",
    "DWI correction (susceptibility field, eddy currents, outliers)",
    "DTI and NODDI fits",
    "FA → T1 (rigid) and the FA channel",
    "T1 → UK Biobank template",
    "Maps to UK Biobank space",
  ]);
  assert.deepEqual(lines("syn"), lines("reverse"));
  assert.ok(lines("none").includes("DWI correction (eddy currents, outliers)"));
});

test("app id is lowercase kebab-case and config is frozen", () => {
  assert.match(APP.id, /^[a-z][a-z0-9-]*$/);
  assert.ok(Object.isFrozen(APP));
});

test("the display limit is a |z| between 0.5 and 20", () => {
  for (const [text, limit] of [["3", 3], [" 2.5 ", 2.5], ["0.5", 0.5], ["20", 20], ["1e1", 10]]) assert.equal(parseZLimit(text), limit, text);
  for (const text of ["", " ", "0", "-3", "0.4", "21", "abc", "NaN", "Infinity"]) assert.equal(parseZLimit(text), null, text);
});

test("the thread budget is a whole number from 1 to the device's threads, 8 (or fewer) when empty", () => {
  assert.equal(DEFAULT_THREADS, 8);
  for (const [text, threads] of [["", 8], ["  ", 8], ["1", 1], [" 8 ", 8], ["22", 22]]) assert.equal(parseThreads(text, 22), threads, text);
  assert.equal(parseThreads("", 4), 4, "the default is capped at the device's threads");
  assert.equal(defaultThreads(22), 8);
  assert.equal(defaultThreads(6), 6);
  for (const text of ["0", "-1", "23", "2.5", "abc", "NaN", "Infinity"]) assert.equal(parseThreads(text, 22), null, text);
  assert.equal(parseThreads("", 0), 1, "a device that reports no threads gets 1");
  assert.equal(parseThreads("2", Number.NaN), null);
});

test("the viewer hides scored voxels whose CSF probability is above the threshold, and only those", () => {
  assert.equal(CSF_HIDE_THRESHOLD, 0.5);
  const valid = Uint8Array.from([1, 1, 1, 1, 0, 1]);
  const csf = Float64Array.from([0, 0.5, 0.51, 1, 0, Number.NaN]);
  assert.deepEqual([...outsideCsf(valid, csf)], [1, 1, 0, 0, 0, 1]);
});
