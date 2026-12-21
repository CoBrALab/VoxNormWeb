// ComBat models before scoring (issue #41), against a generated store and
// generated ComBat models served over HTTP, on the raw route with the
// preprocessing skipped (?preprocessed=<url>, testing only; see preprocessed.mjs):
// the browser's z-maps must be the float64 kernel's on the maps harmonized in
// Node, at the levels VoxNorm's normative --combat uses. FA and MD have models;
// OD has none and is scored uncorrected.
import { test, expect } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "fflate";
import { serveStore } from "./serve-store.mjs";
import { automationRun, prepareRaw, rawRoles, runToEnd, servePreprocessed } from "./preprocessed.mjs";
import { applyLevels, combatLevels, harmonize, loadCombatModel, sexLevel, zmapCpu } from "@neurodesk/voxnormweb";
import { syntheticCombatModel, syntheticMap, syntheticModel, syntheticParams, syntheticTissue, writeSyntheticCombat, writeSyntheticStore } from "@neurodesk/voxnormweb/synthetic-store";

const model = syntheticModel();
const subject = { age: 61.5, sex: "male" };
const markers = ["FA", "MD", "OD"];
const withModels = ["FA", "MD"];
const batches = ["siteA", "siteB"];
const batch = "siteB";
const tissue = syntheticTissue(model);
let dir;
let servers = [];
let storeUrl;
let combatUrl;
const maps = {};
/** The preprocessed folder: FA, MD and OD, and the tissue maps. */
let session;

test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "voxnormweb-combat-e2e-"));
  await writeSyntheticStore(join(dir, "store"), model);
  await writeSyntheticCombat(join(dir, "combat"), model, withModels, { batches });
  const bytes = { probCSF: tissue.probCSF.bytes, probWM: tissue.probWM.bytes };
  for (const [k, marker] of markers.entries()) {
    const map = syntheticMap(model, marker, 200 + k);
    bytes[marker] = map.bytes;
    maps[marker] = { y: map.y };
  }
  session = await servePreprocessed(join(dir, "session"), model, bytes);
  servers = await Promise.all([serveStore(join(dir, "store")), serveStore(join(dir, "combat"))]);
  [storeUrl, combatUrl] = servers.map((server) => `http://127.0.0.1:${server.address().port}`);
  servers.push(session.server);
});
test.afterAll(async () => {
  for (const server of servers) server.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** Expected z on the map's own (x-fastest) grid, which the identity registration makes the native grid too, 0 where not scored: harmonized first when the marker has a model. */
async function expectedVolume(marker) {
  const params = syntheticParams(model, marker);
  const sex = sexLevel(subject.sex);
  let y = maps[marker].y;
  let levels = applyLevels(params.beLevelColumns, params.levelTotals, sex);
  if (withModels.includes(marker)) {
    const combat = await loadCombatModel(syntheticCombatModel(model, marker, { batches }), { marker });
    y = harmonize(combat, y, { batch, covariates: subject }).y;
    levels = combatLevels(params.beLevelColumns, params.levelTotals, sex);
  }
  const { z, valid } = await zmapCpu(params, { age: subject.age, levels, tissue: { probCSF: tissue.probCSF.p, probWM: tissue.probWM.p } }, y);
  const [, n1, n2] = model.shape;
  const volume = new Float32Array(model.shape[0] * n1 * n2);
  for (let v = 0; v < model.nVox; v++) {
    const [i, j, k] = model.ijk.subarray(3 * v, 3 * v + 3);
    if (valid[v]) volume[k + n2 * (j + n1 * i)] = z[v];
  }
  return volume;
}

const prepare = (page) => prepareRaw(page, { ...session, subject, storeUrl });

async function useCombat(page) {
  await page.locator("#combatUrl").fill(combatUrl);
  await page.locator("#combatUrl").dispatchEvent("change");
  await expect(page.locator("#combatBatchField")).toBeVisible();
  await expect(page.locator("#statusText")).toContainText("ComBat models for FA, MD, fit on siteA, siteB");
  await expect(page.locator("#statusText")).toContainText("no model for ICVF, ISOVF, OD");
}

const downloadButtons = (page) => page.locator("#resultList").getByRole("button", { name: "Download", exact: true });

test("with ComBat models the z-maps are the kernel's on the harmonized maps", async ({ page }) => {
  await prepare(page);
  await useCombat(page);
  // The batch must be chosen before a run.
  await expect(page.locator("#runButton")).toBeDisabled();
  await page.locator("#combatBatch").selectOption(batch);
  await expect(page.locator("#runButton")).toBeEnabled();

  await runToEnd(page);
  await expect(page.locator("#statusText")).toContainText("3 z-map(s) ready");
  const log = await page.locator("#technicalLog").textContent();
  // The UK Biobank-like store has no Scanner=Other: the store's most common scanner instead.
  expect(log).toMatch(/FA: [\d,]+ voxels scored at Sex=1, Scanner=cheadle, Sequence=UKB/);
  expect(log).toMatch(new RegExp(`ComBat ${combatUrl}, batch siteB: corrected FA \\([\\d,]+ voxels\\), MD \\([\\d,]+ voxels\\) · no model, scored uncorrected: OD`));

  // The same outputs as without ComBat: each native z-map, then the processed T1.
  const rows = downloadButtons(page);
  await expect(rows).toHaveCount(markers.length + 1);
  const seen = [];
  for (let k = 0; k < markers.length + 1; k++) {
    const pending = page.waitForEvent("download");
    await rows.nth(k).click();
    const download = await pending;
    const name = download.suggestedFilename();
    seen.push(name);
    if (!name.endsWith("_zscore_native.nii.gz")) continue;
    const marker = name.replace("_zscore_native.nii.gz", "");
    const bytes = gunzipSync(new Uint8Array(await readFile(await download.path())));
    const header = new DataView(bytes.buffer, bytes.byteOffset);
    const data = new Float32Array(bytes.slice(header.getFloat32(108, true)).buffer);
    const expected = await expectedVolume(marker);
    let worst = 0, zeroMismatch = 0;
    for (let i = 0; i < expected.length; i++) {
      if ((expected[i] === 0) !== (data[i] === 0)) zeroMismatch++;
      worst = Math.max(worst, Math.abs(data[i] - expected[i]) / Math.max(1, Math.abs(expected[i])));
    }
    console.log(`${marker}: max rel |Δz| ${worst.toExponential(2)}`);
    expect(zeroMismatch, marker).toBe(0);
    expect(worst, marker).toBeLessThan(1e-6);
  }
  expect(seen).toEqual(["FA_zscore_native.nii.gz", "MD_zscore_native.nii.gz", "OD_zscore_native.nii.gz", "T1_processed_native.nii.gz"]);
});

test("a batch missing from a model is an error beside Batch, nothing runs, and the batch is never changed", async ({ page }) => {
  // FA's model knows siteC, MD's does not; a second folder where both know it.
  const partial = join(dir, "combat-partial");
  await writeSyntheticCombat(partial, model, ["FA"], { batches: [...batches, "siteC"] });
  await writeSyntheticCombat(partial, model, ["MD"], { batches });
  const both = join(dir, "combat-both");
  await writeSyntheticCombat(both, model, withModels, { batches: [...batches, "siteC"] });
  const [partialServer, bothServer] = await Promise.all([serveStore(partial), serveStore(both)]);
  const use = async (server) => {
    await page.locator("#combatUrl").fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator("#combatUrl").dispatchEvent("change");
    await expect(page.locator("#combatBatchField")).toBeVisible();
  };
  try {
    await prepare(page);
    await use(partialServer);
    await page.locator("#combatBatch").selectOption("siteC");
    const error = page.locator("#combatBatchError");
    await expect(error).toBeVisible();
    await expect(error).toHaveText("Batch siteC is not in the ComBat model for MD (fit on siteA, siteB): every model must be fit on the scan's batch.");
    await expect(page.locator("#combatBatch")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#runButton")).toBeDisabled();

    // Models that all know the batch: it stays chosen and the error goes.
    await use(bothServer);
    await expect(page.locator("#combatBatch")).toHaveValue("siteC");
    await expect(error).toBeHidden();
    await expect(page.locator("#runButton")).toBeEnabled();

    // Back to the models from the first test, which do not know siteC: still siteC, with the error.
    await page.locator("#combatUrl").fill(combatUrl);
    await page.locator("#combatUrl").dispatchEvent("change");
    await expect(page.locator("#statusText")).toContainText("Batch siteC is not in these ComBat models (fit on siteA, siteB)");
    await expect(page.locator("#combatBatch")).toHaveValue("siteC");
    await expect(page.locator("#combatBatch option:checked")).toHaveText("siteC (not in these models)");
    await expect(error).toHaveText("Batch siteC is not in these ComBat models (fit on siteA, siteB).");
    await expect(page.locator("#runButton")).toBeDisabled();
  } finally {
    partialServer.close();
    bothServer.close();
  }
});

test("removing the ComBat models scores without them again", async ({ page }) => {
  await prepare(page);
  await useCombat(page);
  await page.locator("#combatBatch").selectOption(batch);
  await page.locator("#clearCombatButton").click();
  await expect(page.locator("#combatBatchField")).toBeHidden();
  await runToEnd(page);
  await expect(page.locator("#technicalLog")).not.toContainText("batch siteB: corrected");
  await expect(downloadButtons(page)).toHaveCount(markers.length + 1);
});

test("a ComBat model for the wrong marker is refused with a clear message", async ({ page }) => {
  const wrong = join(dir, "combat-wrong");
  await writeSyntheticCombat(wrong, model, ["FA"], { metaMarker: "MD" });
  const server = await serveStore(wrong);
  try {
    await prepare(page);
    await page.locator("#combatUrl").fill(`http://127.0.0.1:${server.address().port}`);
    await page.locator("#combatUrl").dispatchEvent("change");
    await expect(page.locator("#statusText")).toHaveClass(/error/);
    await expect(page.locator("#statusText")).toContainText("FA.npz is the ComBat model for MD, not FA");
    await expect(page.locator("#combatBatchField")).toBeHidden();
    // No run that would silently score without the models asked for.
    await expect(page.locator("#runButton")).toBeDisabled();
    await page.locator("#clearCombatButton").click();
    await expect(page.locator("#runButton")).toBeEnabled();
  } finally {
    server.close();
  }
});

test("the automation operation takes ComBat models and the batch, and records them", async ({ page }) => {
  await page.goto(`./?preprocessed=${encodeURIComponent(session.url)}`);
  // Each run adopts the transferred files, which it uses up.
  const run = (parameters) => automationRun(page, rawRoles(session.rawFiles), parameters);
  const base = { age: subject.age, sex: subject.sex, storeUrl, combatUrl };
  const missing = await run(base);
  expect(missing.state).toBe("failed");
  expect(JSON.stringify(missing)).toContain("zmap needs batch with ComBat models (siteA, siteB)");

  const report = await run({ ...base, batch });
  expect(report.state, JSON.stringify(report).slice(0, 1500)).toBe("succeeded");
  const text = JSON.stringify(report.report);
  expect(text).not.toContain("harmonized");
  // The provenance names the models, the batch, the markers corrected and the one scored uncorrected.
  expect(text).toMatch(/"combat":\{"models":"[^"]+","batch":"siteB","corrected":\{"FA":\d+,"MD":\d+\},"uncorrected":\["OD"\],"fitted":\{"FA":"2026-12-14T00:00:00","MD":"2026-12-14T00:00:00"\}\}/);
});
