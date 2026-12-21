import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { scoreFiles } from '@neurodesk/voxnormweb/node';
import { syntheticMap, syntheticModel, syntheticTissue, writeSyntheticStore } from '@neurodesk/voxnormweb/synthetic-store';
import { preprocessedFiles } from '../e2e/preprocessed.mjs';

/** Where the page reads the preprocessed folder from: answered by a route, never the network. */
const FOLDER = 'https://voxnormweb-offline.invalid/preprocessed/';
/** Cross-origin headers required on both 200 and 404 responses on a COEP-isolated page. */
const HEADERS = { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' };
/** Tolerance for greedy's B-spline reslice onto the maps' own voxel centres. */
const NATIVE_TOLERANCE = 1e-6;

/** The float32 voxels of a NIfTI-1 file, after its header. */
function floatVoxels(bytes) {
  const offset = bytes.readFloatLE(108);
  const count = (bytes.length - offset) / 4;
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = bytes.readFloatLE(offset + i * 4);
  return out;
}

// The installed desktop app runs a raw session with its preprocessing skipped (?preprocessed, testing
// only): a route serves a generated FA map, tissue maps and an identity registration, the store
// is a generated one (random parameters) given through the app's local-folder store input, and
// the native z-map it downloads must match the voxels the Node build of the same scoring writes
// (the identity registration puts them on the same grid).
export async function verifyOffline(page, { download }) {
  const folder = await mkdtemp(join(tmpdir(), 'offline-nmzarr-'));
  try {
    const model = syntheticModel();
    await writeSyntheticStore(join(folder, 'store'), model);
    const tissue = syntheticTissue(model);
    const { folder: served, raw: files } = preprocessedFiles(model, {
      FA: syntheticMap(model, 'FA').bytes,
      probCSF: tissue.probCSF.bytes,
      probWM: tissue.probWM.bytes,
    });
    await page.context().route(`${FOLDER}**`, (route) => {
      const body = served[new URL(route.request().url()).pathname.split('/').pop()];
      return route.fulfill(body ? { status: 200, body: Buffer.from(body), headers: HEADERS } : { status: 404, headers: HEADERS });
    });
    for (const [name, bytes] of Object.entries(files)) await writeFile(join(folder, name), bytes);
    const url = new URL(page.url());
    url.searchParams.set('preprocessed', FOLDER);
    await page.goto(url.href);
    await page.locator('#rawInput').setInputFiles(Object.keys(files).map((name) => join(folder, name)));
    await page.locator('#age').fill('66');
    await page.locator('#sex').selectOption('female');
    await page.locator('#storeFolder').setInputFiles(join(folder, 'store'));
    await expect(page.locator('#runButton')).toBeEnabled({ timeout: 60000 });
    await page.locator('#runButton').click();
    const button = '#resultList button:has-text("Download") >> nth=0';
    await expect(page.locator(button)).toBeEnabled({ timeout: 120000 });
    const result = await download(button);
    assert.match(result.filename, /(^|[\\/])FA_zscore_native\.nii\.gz$/);
    const bytes = gunzipSync(result.bytes);
    assert.equal(bytes.readInt32LE(0), 348, 'Output must have a NIfTI-1 header');
    assert.ok(bytes.length > bytes.readFloatLE(108), 'Output must contain image data');
    const map = join(folder, 'sub-01_FA.nii');
    await writeFile(map, served['maps_UKB_FA.nii']);
    const prob = {};
    for (const name of ['probCSF', 'probWM']) {
      prob[name] = join(folder, `sub-01_${name}.nii`);
      await writeFile(prob[name], tissue[name].bytes);
    }
    const { files: written } = await scoreFiles({ store: join(folder, 'store'), maps: [map], tissue: prob, covariates: { age: 66, sex: 'female' }, output: join(folder, 'node') });
    const expected = floatVoxels(gunzipSync(await readFile(written[0].output)));
    const actual = floatVoxels(bytes);
    assert.equal(actual.length, expected.length, 'Output must have the same voxel count as the Node build');
    let worst = 0;
    for (let i = 0; i < expected.length; i++) {
      assert.equal(actual[i] === 0, expected[i] === 0, `Voxel ${i} scored by one side only`);
      worst = Math.max(worst, Math.abs(actual[i] - expected[i]) / Math.max(1, Math.abs(expected[i])));
    }
    assert.ok(worst < NATIVE_TOLERANCE, `Output voxels differ from the Node build (max rel |Δz| = ${worst})`);
    return { filename: result.filename, bytes: result.bytes.length };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
