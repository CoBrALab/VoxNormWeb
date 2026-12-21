import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { scoreFiles } from '@neurodesk/voxnormweb/node';
import { syntheticMap, syntheticModel, syntheticNative, syntheticTissue, writeSyntheticStore } from '@neurodesk/voxnormweb/synthetic-store';

/** Where the page reads the preprocessed folder from: answered by a route, never the network. */
const FOLDER = 'https://voxnormweb-offline.invalid/preprocessed/';

/** The voxels of a NIfTI-1 file, after its header. */
const voxels = (bytes) => bytes.subarray(bytes.readFloatLE(108));

// The installed desktop app runs a raw session with its preprocessing skipped (?preprocessed, testing
// only): a route serves a generated FA map, tissue maps and an identity registration, the store
// is a generated one (random parameters) given through the app's local-folder store input, and
// the native z-map it downloads must hold the voxels the Node build of the same scoring writes
// (the identity registration puts them on the same grid).
export async function verifyOffline(page, { download }) {
  const folder = await mkdtemp(join(tmpdir(), 'offline-nmzarr-'));
  try {
    const model = syntheticModel();
    await writeSyntheticStore(join(folder, 'store'), model);
    const tissue = syntheticTissue(model);
    const native = syntheticNative(model);
    const served = {
      'maps_UKB_FA.nii': syntheticMap(model, 'FA').bytes,
      'maps_UKB_probCSF.nii': tissue.probCSF.bytes,
      'maps_UKB_probWM.nii': tissue.probWM.bytes,
      'native_t1.nii': native.t1,
      'native_t1_mask.nii': native.t1Mask,
      'native_affine.mat': native.affine,
      'native_warp_inverse.nii': native.warpInverse,
      'ukb_2mm.nii': native.ukb,
    };
    await page.context().route(`${FOLDER}**`, (route) => {
      const body = served[new URL(route.request().url()).pathname.split('/').pop()];
      return route.fulfill(body ? { status: 200, body: Buffer.from(body), headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' } } : { status: 404 });
    });
    const files = { 'sub-01_T1w.nii': native.t1, 'sub-01_dwi.nii': 'not read', 'sub-01_dwi.bval': '0 1000 1000\n', 'sub-01_dwi.bvec': '0 1 0\n0 0 1\n0 0 0\n', 'sub-01_dwi.json': JSON.stringify({ PhaseEncodingDirection: 'j-' }) };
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
    assert.ok(voxels(gunzipSync(await readFile(written[0].output))).equals(voxels(bytes)), 'Output must hold the Node build\'s z-map voxels');
    return { filename: result.filename, bytes: result.bytes.length };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
