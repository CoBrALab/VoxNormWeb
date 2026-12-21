// The Synb0-DisCo pins the browser fetches agree with the vendored manifest (neurodesk/webapps#1236),
// and they come from upstream's pinned folder unless the page URL names another (testing).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { SYNB0_ASSETS, SYNB0_BASE_URL, synb0ModelUrl } from "../src/raw/synb0-assets.ts";

// The manifest is in vendor/webapps here, and at the repository's root once this app is exported to neurodesk/webapps.
const manifestUrl = ["../../../vendor/webapps/models/sdc-synb0.manifest.json", "../../../models/sdc-synb0.manifest.json"]
  .map((path) => new URL(path, import.meta.url))
  .find((url) => existsSync(url));
if (!manifestUrl) throw new Error("models/sdc-synb0.manifest.json is in neither vendor/webapps nor the repository's root.");
const manifest = JSON.parse(readFileSync(manifestUrl, "utf8"));

test("the Synb0-DisCo pins are the vendored manifest's", () => {
  const pinned = Object.fromEntries(manifest.assets.map(({ filename, bytes, sha256 }) => [filename, { bytes, sha256 }]));
  assert.deepEqual(JSON.parse(JSON.stringify(SYNB0_ASSETS)), pinned);
  assert.equal(SYNB0_BASE_URL, manifest.base_url);
});

test("the model folder is upstream's, or ?synb0Models as an absolute URL ending in /", () => {
  const page = "https://example.org/VoxNormWeb/?x=1";
  assert.equal(synb0ModelUrl("", page), SYNB0_BASE_URL);
  assert.equal(synb0ModelUrl("?synb0Models=models/synb0", page), "https://example.org/VoxNormWeb/models/synb0/");
  assert.equal(synb0ModelUrl("?synb0Models=http%3A%2F%2Flocalhost%3A8000%2Fsynb0%2F", page), "http://localhost:8000/synb0/");
});
