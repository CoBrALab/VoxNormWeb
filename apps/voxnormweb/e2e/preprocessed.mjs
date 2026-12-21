// The raw route on generated data, for the fast specs: a folder the app reads in place of running
// the preprocessing (?preprocessed=<url>, testing only; see src/raw/pipeline.ts), with an identity
// registration, so a run scores the generated maps and takes the z-maps to a T1 on their own grid.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { syntheticNative } from "@neurodesk/voxnormweb/synthetic-store";
import { serveStore } from "./serve-store.mjs";

/**
 * Build the files of a preprocessed folder (`maps_UKB_<name>.nii` plus syntheticNative's outputs)
 * and the dummy raw session files the page needs before it runs.
 */
export function preprocessedFiles(model, maps) {
  const native = syntheticNative(model);
  const folder = {
    ...Object.fromEntries(Object.entries(maps).map(([name, bytes]) => [`maps_UKB_${name}.nii`, bytes])),
    "native_t1.nii": native.t1,
    "native_t1_mask.nii": native.t1Mask,
    "native_affine.mat": native.affine,
    "native_warp_inverse.nii": native.warpInverse,
    "ukb_2mm.nii": native.ukb,
  };
  const raw = {
    "sub-01_T1w.nii": native.t1,
    "sub-01_dwi.nii": "not read",
    "sub-01_dwi.bval": "0 1000 1000\n",
    "sub-01_dwi.bvec": "0 1 0\n0 0 1\n0 0 0\n",
    "sub-01_dwi.json": JSON.stringify({ PhaseEncodingDirection: "j-", TotalReadoutTime: 0.05 }),
  };
  return { folder, raw };
}

/**
 * Write and serve a preprocessed folder: `maps` (name → NIfTI bytes, written as
 * maps_UKB_<name>.nii) and the native inputs of syntheticNative. Returns its URL, the raw files
 * the page needs before it runs (the T1, shown as uploaded, and a DWI series whose contents the
 * shortcut never reads) and the server, to close.
 */
export async function servePreprocessed(dir, model, maps) {
  await mkdir(join(dir, "raw"), { recursive: true });
  const { folder, raw } = preprocessedFiles(model, maps);
  for (const [name, bytes] of Object.entries(folder)) await writeFile(join(dir, name), bytes);
  for (const [name, bytes] of Object.entries(raw)) await writeFile(join(dir, "raw", name), bytes);
  const server = await serveStore(dir);
  const rawFiles = Object.keys(raw).map((name) => join(dir, "raw", name));
  return { url: `http://127.0.0.1:${server.address().port}/`, rawFiles, server };
}

/**
 * Open the app on the preprocessed folder at `url`, drop the raw files, enter the subject, set two
 * threads and the store (a URL, or none to leave it for the caller), and wait for Compute z-maps.
 */
export async function prepareRaw(page, { url, rawFiles, subject, storeUrl }) {
  await page.goto(`./?preprocessed=${encodeURIComponent(url)}`);
  await page.locator("#rawInput").setInputFiles(rawFiles);
  await expect(page.locator("#rawFileList")).toContainText("DWI: sub-01_dwi.nii (3 volumes)");
  await page.locator("#age").fill(String(subject.age));
  await page.locator("#sex").selectOption(subject.sex);
  // Two threads keep the native view's greedy threaded but light, so parallel specs fit a shared machine.
  await page.locator("#advancedSettings > summary").click();
  await page.locator("#threads").fill("2");
  if (storeUrl) {
    await page.locator("#storeUrl").fill(storeUrl);
    await page.locator("#storeUrl").dispatchEvent("change");
    await expect(page.locator("#runButton")).toBeEnabled();
  }
}

/** Click Compute z-maps and wait for the run to end, in success or error. */
export async function runToEnd(page) {
  await page.locator("#runButton").click();
  await page.waitForFunction(() => {
    const status = document.getElementById("statusText");
    return status.classList.contains("error") || /ready|Showing/.test(status.textContent);
  }, null, { timeout: 120000 });
}

/** Hand `files` (role → paths) to the page as the shell does, adopt each role, then start zmap and wait for it to end. */
export async function automationRun(page, files, parameters) {
  for (const [role, paths] of Object.entries(files)) {
    await page.locator("#neurodesk-input-transfer").setInputFiles(paths);
    await page.evaluate((role) => globalThis.neurodeskAutomation.dispatch("adopt", { role }), role);
  }
  return page.evaluate(async (parameters) => {
    const automation = globalThis.neurodeskAutomation;
    await automation.dispatch("start", { parameters });
    for (let i = 0; i < 600; i++) {
      const snapshot = await automation.dispatch("snapshot");
      if (snapshot.state !== "running") return snapshot;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return automation.dispatch("snapshot");
  }, parameters);
}

/** The session's raw files by automation role. */
export const rawRoles = (rawFiles) => {
  const pick = (suffix) => rawFiles.filter((path) => path.endsWith(suffix));
  return { t1: pick("_T1w.nii"), dwi: pick("_dwi.nii"), bval: pick("_dwi.bval"), bvec: pick("_dwi.bvec"), sidecar: pick("_dwi.json") };
};
