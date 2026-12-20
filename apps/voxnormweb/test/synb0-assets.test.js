// The Synb0-DisCo pins the browser fetches agree with the vendored manifest (neurodesk/webapps#1236),
// and the model folder comes from the page URL until upstream hosts the files.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SYNB0_ASSETS, SYNB0_BASE_URL, synb0ModelUrl } from "../src/raw/synb0-assets.ts";

const manifest = JSON.parse(readFileSync(new URL("../../../vendor/webapps/models/sdc-synb0.manifest.json", import.meta.url), "utf8"));

test("the Synb0-DisCo pins are the vendored manifest's", () => {
  const pinned = Object.fromEntries(manifest.assets.map(({ filename, bytes, sha256 }) => [filename, { bytes, sha256 }]));
  assert.deepEqual(JSON.parse(JSON.stringify(SYNB0_ASSETS)), pinned);
  // Hosted upstream: then SYNB0_BASE_URL should follow the manifest's base_url.
  assert.equal(SYNB0_BASE_URL, manifest.base_url ?? null);
});

test("the model folder comes from ?synb0Models, as an absolute URL ending in /", () => {
  const page = "https://example.org/VoxNormWeb/?x=1";
  assert.equal(synb0ModelUrl("", page), SYNB0_BASE_URL);
  assert.equal(synb0ModelUrl("?synb0Models=models/synb0", page), "https://example.org/VoxNormWeb/models/synb0/");
  assert.equal(synb0ModelUrl("?synb0Models=http%3A%2F%2Flocalhost%3A8000%2Fsynb0%2F", page), "http://localhost:8000/synb0/");
});
