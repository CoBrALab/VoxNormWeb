// The whole app on the raw route against a generated store with random parameters (no data
// needed, so it runs on every CI job): the preprocessing is skipped (?preprocessed=<url>, testing
// only) and replaced by generated UK Biobank-space maps with an identity registration, so the
// scoring, the native view, the display and the downloads are compared with the float64 kernel run
// in Node on the same parameters.
import { test, expect } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "fflate";
import { serveStore } from "./serve-store.mjs";
import { automationRun, prepareRaw, rawRoles, runToEnd, servePreprocessed } from "./preprocessed.mjs";
import { applyLevels, sexLevel, zmapCpu } from "@neurodesk/voxnormweb";
import { storeVoxelAt, syntheticMap, syntheticModel, syntheticParams, syntheticTissue, writeSyntheticStore } from "@neurodesk/voxnormweb/synthetic-store";
import { decodePng } from "./png.js";
import cetD1 from "../src/colormaps/cet-d1.json" with { type: "json" };

const model = syntheticModel();
const subject = { age: 66.5, sex: "female" };
const markers = ["FA", "MD", "OD"];
let dir;
const servers = [];
let storeUrl;
/** The preprocessed folder every test but the edge cases runs on: FA, MD and OD, and the tissue maps. */
let session;
const maps = {};
const tissue = syntheticTissue(model);
const tissueBytes = { probCSF: tissue.probCSF.bytes, probWM: tissue.probWM.bytes };

/** Serve a preprocessed folder of `extra` maps (name → bytes) beside the tissue maps; it closes with the others. */
async function preprocessed(name, extra) {
  const served = await servePreprocessed(join(dir, name), model, { ...tissueBytes, ...extra });
  servers.push(served.server);
  return served;
}

test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "voxnormweb-e2e-"));
  await writeSyntheticStore(join(dir, "store"), model);
  for (const [k, marker] of markers.entries()) maps[marker] = syntheticMap(model, marker, 100 + k);
  session = await preprocessed("session", Object.fromEntries(markers.map((m) => [m, maps[m].bytes])));
  const store = await serveStore(join(dir, "store"));
  servers.push(store);
  storeUrl = `http://127.0.0.1:${store.address().port}/`;
});
test.afterAll(async () => {
  for (const server of servers) server.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const prepare = (page, folder = session) => prepareRaw(page, { ...folder, subject, storeUrl });

/** Float32 voxels of a downloaded .nii.gz, and its header view. */
async function readZmap(download) {
  const bytes = gunzipSync(new Uint8Array(await readFile(await download.path())));
  const header = new DataView(bytes.buffer, bytes.byteOffset);
  return { header, data: new Float32Array(bytes.slice(header.getFloat32(108, true)).buffer) };
}

/** The float64 kernel's z-scores of `y`, at the levels and tissue the app scores at. */
function expectedZ(marker, y) {
  const params = syntheticParams(model, marker);
  const levels = applyLevels(params.beLevelColumns, params.levelTotals, sexLevel(subject.sex));
  return zmapCpu(params, { age: subject.age, levels, tissue: { probCSF: tissue.probCSF.p, probWM: tissue.probWM.p } }, y);
}

/** Expected z on the maps' own (x-fastest) grid, which the identity registration makes the native grid too; 0 where not scored. */
async function expectedVolume(marker) {
  const { z, valid } = await expectedZ(marker, maps[marker].y);
  const [n0, n1, n2] = model.shape;
  const volume = new Float32Array(n0 * n1 * n2);
  for (let v = 0; v < model.nVox; v++) {
    const [i, j, k] = model.ijk.subarray(3 * v, 3 * v + 3);
    if (valid[v]) volume[k + n2 * (j + n1 * i)] = z[v];
  }
  return volume;
}

/** Largest relative difference of a native z-map from the kernel's, and the voxels scored by one side only. */
function compare(data, expected) {
  let worst = 0, zeroMismatch = 0;
  for (let i = 0; i < expected.length; i++) {
    if ((expected[i] === 0) !== (data[i] === 0)) zeroMismatch++;
    worst = Math.max(worst, Math.abs(data[i] - expected[i]) / Math.max(1, Math.abs(expected[i])));
  }
  return { worst, zeroMismatch };
}

/** The native z-map a download holds matches the kernel's. */
async function expectKernel(download) {
  const marker = download.suggestedFilename().replace("_zscore_native.nii.gz", "");
  const { header, data } = await readZmap(download);
  expect(header.getInt16(68, true), "z-score intent").toBe(5);
  const { worst, zeroMismatch } = compare(data, await expectedVolume(marker));
  console.log(`${marker}: max rel |Δz| ${worst.toExponential(2)}`);
  expect(zeroMismatch, `${marker}: voxels scored by one side only`).toBe(0);
  expect(worst, marker).toBeLessThan(NATIVE_TOLERANCE);
}

/** Native z-maps go through greedy's B-spline reslice, here at the maps' own voxel centres: the values come back unchanged. */
const NATIVE_TOLERANCE = 1e-6;

/** The result list's Download buttons: each native z-map's, then the processed T1's. */
const downloadButtons = (page) => page.locator("#resultList").getByRole("button", { name: "Download", exact: true });

test("native z-maps match the float64 kernel on a generated store, with the processed T1", async ({ page }) => {
  await prepare(page);
  await runToEnd(page);
  await expect(page.locator("#statusText")).not.toHaveClass(/error/);
  const log = await page.locator("#technicalLog").textContent();
  expect(log).toContain("Testing: preprocessing skipped");
  expect(log).toMatch(/FA: [\d,]+ voxels scored at Sex=0, Scanner=cheadle, Sequence=UKB/);
  expect(log).toMatch(/probability outside the training range/);
  // Each clamped covariate once for the run, not once per marker (issue #32).
  for (const name of ["CSF", "WM"]) expect(log.split(`${name} probability outside the training range`).length).toBeLessThanOrEqual(2);

  const rows = downloadButtons(page);
  await expect(rows).toHaveCount(markers.length + 1);
  const names = [];
  for (let k = 0; k < markers.length + 1; k++) {
    const pending = page.waitForEvent("download");
    await rows.nth(k).click();
    const download = await pending;
    names.push(download.suggestedFilename());
    if (download.suggestedFilename().endsWith("_zscore_native.nii.gz")) await expectKernel(download);
  }
  expect(names).toEqual(["FA_zscore_native.nii.gz", "MD_zscore_native.nii.gz", "OD_zscore_native.nii.gz", "T1_processed_native.nii.gz"]);
});

test("a local store folder works like a store URL", async ({ page }) => {
  await prepareRaw(page, { ...session, subject });
  await page.locator("#storeFolder").setInputFiles(join(dir, "store"));
  await expect(page.locator("#storeInfo")).toContainText("store ·");
  await runToEnd(page);
  await expect(page.locator("#statusText")).not.toHaveClass(/error/);
  const pending = page.waitForEvent("download");
  await downloadButtons(page).first().click();
  await expectKernel(await pending);
});

test("a map off the store's grid is skipped and named; the others are still scored", async ({ page }) => {
  const shifted = syntheticMap(model, "ICVF", 7).bytes;
  new DataView(shifted.buffer).setFloat32(280 + 12, -11, true); // half a voxel along x
  await prepare(page, await preprocessed("shifted", { ...Object.fromEntries(markers.map((m) => [m, maps[m].bytes])), ICVF: shifted }));
  await runToEnd(page);
  await expect(page.locator("#statusText")).toContainText("skipped ICVF");
  await expect(page.locator("#technicalLog")).toContainText("its origin is off the template's voxel centres");
  await expect(downloadButtons(page)).toHaveCount(markers.length + 1);
});

test("a map with nothing to score is skipped and named; the others are still scored", async ({ page }) => {
  const empty = syntheticMap(model, "ICVF", 9).bytes;
  const view = new DataView(empty.buffer, empty.byteOffset);
  const [n0, n1, n2] = model.shape;
  for (let at = empty.length - 4 * n0 * n1 * n2; at < empty.length; at += 4) view.setFloat32(at, 0, true);
  await prepare(page, await preprocessed("empty", { ...Object.fromEntries(markers.map((m) => [m, maps[m].bytes])), ICVF: empty }));
  await runToEnd(page);
  await expect(page.locator("#statusText")).toContainText(`${markers.length} z-map(s) ready`);
  await expect(page.locator("#statusText")).toContainText("skipped ICVF");
  await expect(page.locator("#technicalLog")).toContainText("ICVF: no voxel could be scored");
  await expect(downloadButtons(page)).toHaveCount(markers.length + 1);
});

/** Store voxels a view voxel (1 mm, centre `mm`) can map to: the 2 mm centres nearest it, two along an axis where it sits halfway. */
function candidateVoxels(mm) {
  const origin = [-12, -14, -12];
  const axes = mm.map((c, a) => {
    const t = (c - origin[a]) / 2;
    return Number.isInteger(t) ? [t] : [Math.floor(t), Math.ceil(t)];
  });
  const out = [];
  for (const i of axes[0]) for (const j of axes[1]) for (const k of axes[2]) out.push(storeVoxelAt(model, [origin[0] + 2 * i, origin[1] + 2 * j, origin[2] + 2 * k]));
  return out;
}

test("the readout gives the true z of the UKB voxel under the crosshair", async ({ page }) => {
  await prepare(page);
  await runToEnd(page);
  await expect(page.locator("#statusText")).not.toHaveClass(/error/);
  const { z, valid, outside } = await expectedZ("FA", maps.FA.y);

  await page.locator("nd-viewer-toolbar").getByRole("button", { name: "Axial", exact: true }).click();
  const box = await page.locator("#gl1").boundingBox();
  let scored = 0;
  // NiiVue reports only moves of the crosshair, so each probe is a new position; the first click
  // after the view changes is not reported.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(300);
  let last = await page.locator("#location").textContent();
  for (const [dx, dy] of [[40, -30], [-50, 20], [15, 45], [-30, -45], [60, 5], [10, -15], [-20, 30], [35, 35]]) {
    await page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
    await expect.poll(() => page.locator("#location").textContent()).not.toBe(last);
    const text = (last = await page.locator("#location").textContent());
    if (!text) continue; // outside the T1
    const centre = text.match(/^(-?[\d.]+), (-?[\d.]+), (-?[\d.]+) mm/).slice(1).map(Number);
    const candidates = candidateVoxels(centre);
    if (!text.includes("z =")) {
      expect(text, `at ${centre}`).toContain("FA not scored");
      expect(candidates.some((v) => v < 0 || !valid[v]), `at ${centre}: an unscored voxel there`).toBe(true);
      continue;
    }
    const value = Number(text.match(/z = (-?[\d.]+)/)[1]);
    const v = candidates.find((c) => c >= 0 && valid[c] && Math.abs(z[c] - value) < 1e-3);
    expect(v, `at ${centre}: z ${value} is the kernel's z of a UKB voxel there`).toBeDefined();
    // The tissue covariates clamped at the voxel (kernel bits 2 CSF, 4 WM); Hide clamped is off.
    const named = ["CSF", "WM"].filter((_, k) => outside[v] & (2 << k)).join(" and ");
    if (named) expect(text, `at ${centre}`).toContain(`${named} clamped`);
    else expect(text, `at ${centre}`).not.toContain("clamped");
    expect(text, "Hide clamped is off").not.toContain("clamped)");
    scored++;
  }
  expect(scored, "some probes land on scored voxels").toBeGreaterThan(1);
});

/** Pixels of the canvas above the colorbar (its bottom eighth), as { width, height, rgba }. */
async function canvasPixels(canvas) {
  const image = decodePng(await canvas.screenshot());
  return { ...image, height: Math.floor(image.height * 7 / 8) };
}
const near = (rgba, i, [r, g, b], tolerance = 3) => Math.abs(rgba[i] - r) <= tolerance && Math.abs(rgba[i + 1] - g) <= tolerance && Math.abs(rgba[i + 2] - b) <= tolerance;

test("the z-map sits over the subject's T1, with opacity from |z| or uniform", async ({ page }) => {
  await prepare(page);
  await runToEnd(page);
  await expect(page.locator("#statusText")).toContainText("z-map(s) ready");
  const canvas = page.locator("#gl1");
  // Uniform opacity instead of |z|: the slider takes over, and the view changes with it.
  const fromZ = page.locator("#opacityFromZ");
  const slider = page.locator("#overlayOpacity");
  await expect(fromZ).toBeChecked();
  await expect(fromZ).toBeEnabled();
  await expect(slider).toBeDisabled();
  const byZ = await canvas.screenshot();
  await fromZ.uncheck();
  await expect(slider).toBeEnabled();
  await expect(page.locator("#statusText")).toContainText("over the subject's T1 · opacity 100%");
  const full = await canvas.screenshot();
  expect(Buffer.compare(full, byZ), "uniform opacity differs from |z| opacity").not.toBe(0);
  await slider.fill("0.3");
  await expect(page.locator("#overlayOpacityValue")).toHaveText("30%");
  await expect(page.locator("#statusText")).toContainText("opacity 30%");
  expect(Buffer.compare(await canvas.screenshot(), full), "the slider changes the view").not.toBe(0);

  // Other markers keep the opacity setting.
  await page.locator("#resultList").getByRole("button", { name: "View", exact: true }).nth(2).click();
  await expect(page.locator("#statusText")).toContainText("z-map over the subject's T1 · opacity 30%");
  await fromZ.check();
  await expect(slider).toBeDisabled();
  await expect(page.locator("#statusText")).toContainText("opacity grows with |z|");
});

test("unscored voxels show the T1 and saturated voxels take CET-D1's end colours, in either opacity mode", async ({ page }) => {
  await prepare(page);
  await runToEnd(page);
  await expect(page.locator("#statusText")).toContainText("z-map(s) ready");
  await page.locator("nd-viewer-toolbar").getByRole("button", { name: "Axial", exact: true }).click();
  // Hide CSF would leave more of the T1 bare; off, only the unscored voxels do.
  await page.locator("#hideCsf").uncheck();
  const canvas = page.locator("#gl1");
  const settle = () => page.waitForTimeout(300);

  // Unscored voxels show the bare T1 in both modes. The reference is the T1 through a fully
  // transparent z-map (uniform at 0%), on the same layout (colorbar included).
  const opacity = page.locator("#overlayOpacity");
  await page.locator("#opacityFromZ").uncheck();
  await opacity.fill("0");
  await expect(page.locator("#statusText")).toContainText("opacity 0%");
  await settle();
  const bare = await canvasPixels(canvas);
  await opacity.fill("1");
  await expect(page.locator("#statusText")).toContainText("opacity 100%");
  await settle();
  const uniform = await canvasPixels(canvas);
  await page.locator("#opacityFromZ").check();
  await expect(page.locator("#statusText")).toContainText("opacity grows with |z|");
  await settle();
  const byZ = await canvasPixels(canvas);
  let shown = 0, untouched = 0, untouchedByZ = 0;
  for (let i = 0; i < bare.width * bare.height * 4; i += 4) {
    if (near(bare.rgba, i, [0, 0, 0], 0)) continue; // outside the image
    shown++;
    // At 100% every scored voxel is opaque, so the pixels it leaves as they were are the unscored ones.
    if (!near(uniform.rgba, i, bare.rgba.slice(i, i + 3), 2)) continue;
    untouched++;
    if (near(byZ.rgba, i, bare.rgba.slice(i, i + 3), 2)) untouchedByZ++;
  }
  console.log(`unscored share of the slice: ${(untouched / shown).toFixed(3)}`);
  // Part of the slice is unscored here; drawing it (near-white, an old bug) leaves almost none.
  expect(untouched / shown, "unscored voxels leave the T1 as it is at 100% uniform opacity").toBeGreaterThan(0.05);
  expect(untouchedByZ / untouched, "and with opacity from |z|").toBeGreaterThan(0.99);

  // Saturated voxels: CET-D1's end colours, in either mode.
  await page.locator("#zLimit").fill("0.5");
  await page.locator("#zLimit").dispatchEvent("change");
  await expect(page.locator("#statusText")).toContainText("|z| = 0.5");
  const ends = [[cetD1.R[0], cetD1.G[0], cetD1.B[0]], [cetD1.R.at(-1), cetD1.G.at(-1), cetD1.B.at(-1)]];
  for (const fromZ of [false, true]) {
    await page.locator("#opacityFromZ").setChecked(fromZ);
    await settle();
    const image = await canvasPixels(canvas);
    let atEnds = 0;
    for (let i = 0; i < image.width * image.height * 4; i += 4) if (ends.some((colour) => near(image.rgba, i, colour))) atEnds++;
    expect(atEnds, `pixels at CET-D1's end colours (from |z| ${fromZ})`).toBeGreaterThan(1000);
  }
});

test("the ±|z| box sets where the colour saturates, for display only", async ({ page }) => {
  await prepare(page);
  await runToEnd(page);
  const box = page.locator("#zLimit");
  const canvas = page.locator("#gl1");
  await expect(box).toHaveValue("3");
  const atThree = await canvas.screenshot();

  await box.fill("1");
  await box.dispatchEvent("change");
  await expect(page.locator("#statusText")).toContainText("colour saturated at |z| = 1");
  expect(Buffer.compare(await canvas.screenshot(), atThree), "a lower limit changes the view").not.toBe(0);

  await box.fill("0");
  await box.dispatchEvent("change");
  await expect(page.locator("#statusText")).toHaveClass(/error/);
  await expect(page.locator("#statusText")).toContainText("must be a |z| from 0.5 to 20; kept 1");
  await expect(box).toHaveValue("1");

  // Other markers use the same limit; the download keeps the true values.
  await page.locator("#resultList").getByRole("button", { name: "View", exact: true }).nth(2).click();
  await expect(page.locator("#statusText")).toContainText("|z| = 1");
  const pending = page.waitForEvent("download");
  await downloadButtons(page).first().click();
  await expectKernel(await pending);
  expect((await expectedVolume("FA")).some((value) => Math.abs(value) > 1), "the map has |z| beyond the display limit").toBe(true);
});

/** The canvas once it has stopped changing: two screenshots in a row alike, not a fixed wait. */
async function settledShot(canvas) {
  let last = await canvas.screenshot();
  for (let k = 0; k < 50; k++) {
    await canvas.page().waitForTimeout(100);
    const next = await canvas.screenshot();
    if (Buffer.compare(next, last) === 0) return next;
    last = next;
  }
  throw new Error("the viewer did not settle in 5 s");
}

/** Waits until the canvas no longer looks as `before` did (the viewer has redrawn after a change). */
async function expectRedrawn(canvas, before, message) {
  await expect.poll(async () => Buffer.compare(await canvas.screenshot(), before) !== 0, { message, timeout: 10_000 }).toBe(true);
}

test("Hide CSF hides the voxels where the subject is mostly CSF, for display only", async ({ page }) => {
  await prepare(page);
  await runToEnd(page);
  const box = page.locator("#hideCsf");
  const canvas = page.locator("#gl1");
  await expect(box).toBeChecked();
  const hidden = await settledShot(canvas);
  const showingLines = async () => ((await page.locator("#technicalLog").textContent()).match(/Showing FA z-map/g) ?? []).length;
  const logged = await showingLines();
  await box.uncheck();
  await expect(page.locator("#statusText")).toContainText("Showing FA z-map");
  await expect(page.locator("#statusText")).not.toContainText("hidden where CSF");
  await expectRedrawn(canvas, hidden, "showing the CSF voxels changes the view");
  await box.check();
  await expect(page.locator("#statusText")).toContainText("hidden where CSF probability > 0.5");
  // A redisplay from the box changes the status bar only, not the log.
  expect(await showingLines()).toBe(logged);
  // The download keeps every scored voxel, CSF included, whatever the box says.
  const pending = page.waitForEvent("download");
  await downloadButtons(page).first().click();
  await expectKernel(await pending);
});

test("Hide clamped hides the voxels where CSF or WM was clamped, for display only", async ({ page }) => {
  await prepare(page);
  await runToEnd(page);
  const box = page.locator("#hideClamped");
  const canvas = page.locator("#gl1");
  await expect(box).not.toBeChecked();
  const shown = await settledShot(canvas);
  const showingLines = async () => ((await page.locator("#technicalLog").textContent()).match(/Showing FA z-map/g) ?? []).length;
  const logged = await showingLines();
  await box.check();
  // The synthetic subject has clamped voxels, some on the slice shown: the view must change.
  await expect(page.locator("#statusText")).toContainText("hidden where CSF or WM was clamped");
  await expectRedrawn(canvas, shown, "hiding the clamped voxels changes the view (needs a clamped voxel on the slice shown)");
  // Another marker keeps the box on. Redisplays from the box change the status bar only: the one
  // new FA line in the log is from viewing FA again.
  await page.locator("#resultList").getByRole("button", { name: "View", exact: true }).nth(2).click();
  await expect(page.locator("#statusText")).toContainText(/Showing (MD|OD) z-map.*hidden where CSF or WM was clamped/);
  await page.locator("#resultList").getByRole("button", { name: "View", exact: true }).nth(0).click();
  await expect(page.locator("#statusText")).toContainText(/Showing FA z-map/);
  await box.uncheck();
  await expect(page.locator("#statusText")).not.toContainText("clamped");
  expect(await showingLines()).toBe(logged + 1);
  // The download keeps every scored voxel, clamped ones included, whatever the box says.
  await box.check();
  const pending = page.waitForEvent("download");
  await downloadButtons(page).first().click();
  await expectKernel(await pending);
});

test("the T1 is shown as soon as it is uploaded", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#emptyState")).toBeVisible();
  await page.locator("#rawInput").setInputFiles(session.rawFiles.filter((path) => path.endsWith("_T1w.nii")));
  await expect(page.locator("#emptyState")).toBeHidden();
  await expect(page.locator("#technicalLog")).toContainText("T1 sub-01_T1w.nii shown as uploaded");
  await page.locator("#clearRawButton").click();
  await expect(page.locator("#emptyState")).toBeVisible();
});

test.describe("persistent cache", () => {
  // Playwright cannot route requests a service worker makes; the preview server
  // sends the isolation headers itself, so the isolation worker is not needed.
  test.use({ serviceWorkers: "block" });

  test("a store at a pinned Hugging Face URL is read from the browser cache on the next visit", async ({ page }) => {
    const base = `https://huggingface.co/datasets/test/webapps/resolve/${"c".repeat(40)}/store/`;
    let requests = 0;
    await page.route(`${base}**`, async (route) => {
      requests++;
      const request = route.request();
      const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Content-Range, Content-Length", "Cross-Origin-Resource-Policy": "cross-origin" };
      let bytes;
      try {
        bytes = await readFile(join(dir, "store", decodeURIComponent(new URL(request.url()).pathname.slice(new URL(base).pathname.length))));
      } catch {
        return route.fulfill({ status: 404, headers: cors });
      }
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers().range ?? "");
      if (!range) return route.fulfill({ status: 200, headers: cors, body: bytes });
      const start = range[1] === "" ? Math.max(0, bytes.length - Number(range[2])) : Number(range[1]);
      const end = range[1] === "" || range[2] === "" ? bytes.length - 1 : Math.min(Number(range[2]), bytes.length - 1);
      return route.fulfill({ status: 206, headers: { ...cors, "Content-Range": `bytes ${start}-${end}/${bytes.length}` }, body: bytes.subarray(start, end + 1) });
    });
    const run = async () => {
      await prepareRaw(page, { ...session, subject, storeUrl: base });
      await runToEnd(page);
      await expect(page.locator("#statusText")).not.toHaveClass(/error/);
    };
    await run();
    const first = requests;
    expect(first).toBeGreaterThan(10);
    requests = 0;
    await run();
    expect(requests, "the second visit reads every chunk from Cache Storage").toBe(0);
    // Clearing the cache sends the next visit back to the network.
    await page.locator("#clearCacheButton").click();
    await expect(page.locator("#statusText")).toHaveText("Cached models cleared");
    await run();
    expect(requests).toBe(first);
  });
});

test("the automation operation runs a raw session and returns the native z-maps and the T1", async ({ page }) => {
  await page.goto(`./?preprocessed=${encodeURIComponent(session.url)}`);
  const report = await automationRun(page, rawRoles(session.rawFiles), { age: subject.age, sex: subject.sex, storeUrl });
  expect(report.state, JSON.stringify(report).slice(0, 1500)).toBe("succeeded");
  const text = JSON.stringify(report.report.artifacts);
  expect(text).toContain("zmap");
  expect(text).toContain("t1");
  expect(text).not.toContain("outside");
});
