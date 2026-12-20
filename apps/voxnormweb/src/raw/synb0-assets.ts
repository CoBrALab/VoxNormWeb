// The Synb0-DisCo files the browser fetches (neurodesk/webapps#1236): the five ONNX folds of
// Synb0-DisCo v3.1's network and three MNI 2009c images, pinned by size and SHA-256 as the vendored
// models/sdc-synb0.manifest.json pins them (test/synb0-assets.test.js checks that the two agree).
// @neurodesk/sdc exports its pipeline but not its asset list, hence this copy.

/** Size and SHA-256 of each file. */
export const SYNB0_ASSETS = Object.freeze({
  "fold1.onnx": Object.freeze({ bytes: 77358051, sha256: "4b9821cc6cf34fe8f27a15b60e6e4d1c17a4131b0b5f04631ef6d7a251c8ef07" }),
  "fold2.onnx": Object.freeze({ bytes: 77358051, sha256: "775a761bf017ed2eefb3d3ea354052f1f16e25a76de535f2461796811e0bcdbe" }),
  "fold3.onnx": Object.freeze({ bytes: 77358051, sha256: "820f546139286f89445c065850e9c792ab43a7e22b17905315e8cafba2da9194" }),
  "fold4.onnx": Object.freeze({ bytes: 77358051, sha256: "51f0fa894e45feba505b5a3d9e1bbc258968b912f873670f2663f1e9142ee956" }),
  "fold5.onnx": Object.freeze({ bytes: 77358051, sha256: "d2bef27be97ca77905a87c07b5ad8b7252e677b0f9ab81119bf195f07fe02bc4" }),
  "mni_icbm152_t1_tal_nlin_asym_09c_mask.nii.gz": Object.freeze({ bytes: 6277876, sha256: "bfdceba18ba0a7d72eab955253f42502736c1e0abdc04dfa0a04aac3fac6cbf8" }),
  "mni_icbm152_t1_tal_nlin_asym_09c_2_5.nii.gz": Object.freeze({ bytes: 1926444, sha256: "2b42cad99220f6f37528e3b2906b4a1b6f4e87532c570d656b166d4913858453" }),
  "mni_icbm152_t1_tal_nlin_asym_09c_mask_2_5.nii.gz": Object.freeze({ bytes: 709140, sha256: "4ab74a441331706ecc923ab412da2b8bf1da5ecc118eb3e19e5530bf18d4a54f" }),
});

/**
 * The folder that serves the files, or null while they are not hosted: Synb0-DisCo's weights were
 * trained on HCP and BLSA data, and upstream has yet to accept their data-use terms (the manifest's
 * upload status is "pending"). Until then the app offers Synb0-DisCo only when the page URL names a
 * folder (?synb0Models=…, for testing), and otherwise keeps SyN-SDC.
 */
export const SYNB0_BASE_URL: string | null = null;

/**
 * The folder to fetch the files from: `?synb0Models=<folder URL>` in the page URL (testing), else
 * SYNB0_BASE_URL. An absolute URL ending in "/", or null when there is none.
 * `search` is the page's location.search; `base` the page's URL, which a relative folder is resolved against.
 */
export function synb0ModelUrl(search: string, base: string): string | null {
  const given = new URLSearchParams(search).get("synb0Models") || SYNB0_BASE_URL;
  if (!given) return null;
  const url = new URL(given, base).href;
  return url.endsWith("/") ? url : `${url}/`;
}
