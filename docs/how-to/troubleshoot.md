# Troubleshooting

Find the message you see, or the problem, and do what it says. The status line shows the last message, and **Technical log** under the viewer keeps them all.

## Raw mode

### "Raw data needs WebGPU for SynthSeg, which this browser or device does not offer."

The tissue step (SynthSeg) runs on the GPU through WebGPU.

- Use a recent Chrome or Edge on a desktop or laptop computer.
- In Chrome, open `chrome://gpu` and check that WebGPU is listed as hardware accelerated. If it is disabled, update the graphics driver, or turn on hardware acceleration in the browser's settings.
- If you have the maps already, use **Maps in UK Biobank space** instead: it needs no GPU.

### "Preprocessing needs a cross-origin isolated page…"

The WebAssembly tools need shared memory, which browsers give only to a cross-origin isolated page. On GitHub Pages, a service worker makes the page isolated.

1. Reload the page once. The service worker takes effect after the first load.
2. If it persists, check that the browser does not block service workers or third-party storage for the site (private windows and some privacy extensions do).
3. If you serve the app yourself, send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (or `credentialless`). `pnpm dev` and `vite preview` already do.

### "The brain is too large for SynthSeg on this device's GPU…, even cropped."

SynthSeg's largest GPU buffer takes 288 bytes per padded voxel. The app crops the T1 around the brain to fit the device's buffer limit, and this message means even the crop does not fit. The run stops right after SynthStrip, before the long steps. Use a computer whose GPU allows larger buffers (most dedicated GPUs allow 2 GiB or more).

For tests only, `?synthsegVoxelSize=1.5` makes SynthSeg fit on small GPUs, but the results then differ from VoxNorm's ([testing settings](set-threads-and-testing-settings.md#run-synthseg-at-a-coarser-voxel-size-testing-only)).

### "Still needed: …"

The app has not found every file it needs, or the phase-encoding direction. See [How to prepare raw inputs](prepare-raw-inputs.md).

### "The series has N volumes but the gradient files list M." or a message about the `.bval` or `.bvec`

The gradient files do not match the series. Check that they come from the same conversion as the image, and that the `.bvec` has three rows.

### "The reverse-PE image's dimensions (…) differ from the series' (…)."

The reverse image must have the same matrix as the series. If your reverse image was acquired with another matrix, it cannot be used: remove it, and the app uses Synb0-DisCo or SyN-SDC.

### "NODDI needs two shells…" or "NODDI needs ≥ 12 directions on each shell…" in the log

The series supports DTI only. The app makes FA and MD and scores them, and makes no ICVF, ISOVF or OD.

### The run takes much longer than an hour

- Check **Advanced settings → Threads**: the default is 8, or fewer if the browser reports fewer.
- Other heavy tabs or programs slow the run down.
- Without a reverse image, the Synb0-DisCo or SyN-SDC field takes a few minutes more, and Synb0-DisCo first downloads its model files (about 400 MB, kept in the browser's cache).

## Maps mode

### "…: not on the 97×115×97 template grid at … mm; …"

The map is not on the UK Biobank 2 mm grid that the store's models live on. The maps must be resampled to that grid, as VoxNorm's `maps_ukb_space` outputs are. Any axis order or direction of the same grid is fine. If you have raw data, use **Raw DWI and T1**.

### "… map(s) loaded · add the CSF probability and WM probability maps" (and **Compute z-maps** stays disabled)

Both tissue maps are required. Add the subject's SynthSeg `probCSF` and `probWM` maps on the same grid. If a file is there but not recognized, the status line also says `choose what … map(s) are`: choose its role in the list next to its name.

### "Same marker or tissue twice; set to "Not used": …"

Two files got the same role. Choose the right role for each in the list next to its name.

### "ISOVF needs the FA map…"

ISOVF is scored only where FA is a number other than 0. Add the FA map of the same session.

### "…: no voxel could be scored (…)"

No voxel had a model, a value and a finite log of both tissue probabilities. The message says which. Check that the map and the tissue maps belong to the same subject and grid, and that the tissue maps are probabilities from 0 to 1.

## Model store and ComBat models

### The model store does not open

Every failure to open a store reads `<store> is not a readable model store (<reason>)`, or names the check that failed. The reason says what went wrong:

| Message | Do this |
|---|---|
| `… is not a readable model store (Not found: v3 consolidated metadata)` | Nothing answered at `<store>/zarr.json`. Check the URL or folder: it must be the store's top folder, the one that holds `zarr.json`. |
| `… is not a readable model store (Failed to fetch)` (Node: `fetch failed`) | The server did not answer, or the browser blocked the answer. Check that the server is running and sends CORS headers. A plain-HTTP URL is blocked from the HTTPS Pages site, except `http://127.0.0.1` and `http://localhost`: serve the store over HTTPS, or from `127.0.0.1`. |
| `… is not a readable model store (Unexpected response status …)` | The server answered with an error. Check that it answers Range requests, including suffix ranges ([How to choose and serve a model store](serve-model-store.md#from-a-web-host)). Use `serve-store.mjs`, not `python -m http.server`. |
| `… model store format … is not supported (expected 0.3)` | The store is from another VoxNorm version. Use an nmzarr 0.3 store, such as `models_v03.zarr`. |
| `…: unsupported model design (…)` or `…: unsupported model sizes (…)` | The marker was fitted with another model design than the one the app implements. The app refuses it rather than give wrong z-scores. |

### "… no ComBat model found (FA.npz, MD.npz, …)"

The folder holds no file with a marker's name. The files must be named `FA.npz`, `MD.npz`, `ICVF.npz`, `ISOVF.npz` or `OD.npz`. Over a URL, the app asks for each name in turn and takes an answer of 403, 404 or 410 as "no model for that marker".

### "…/FA.npz: … (is the server reachable, and does it allow CORS?)" or "…/FA.npz: HTTP …"

The ComBat URL did not answer, or answered with another error than 403, 404 or 410. Check the URL, and that the server sends CORS headers, as for a [model store](serve-model-store.md#from-a-web-host).

### "Batch … is not in the ComBat model(s) for …"

Every model must have been fitted on the scan's batch. See [How to harmonize with ComBat models](use-combat-models.md#give-the-app-the-models).

## Still stuck

Open an issue at <https://github.com/CoBrALab/VoxNormWeb/issues> with the browser and its version, the technical log (**Copy** in its header) and what you did. Do not attach subject data.
