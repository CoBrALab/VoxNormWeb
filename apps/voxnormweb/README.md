# VoxNormWeb

VoxNormWeb scores one person's diffusion microstructure maps against voxelwise normative models of the UK Biobank population and writes a z-score map for each. It starts from raw DWI and T1 data or from maps already in UK Biobank space. Everything runs in the browser: the data are never uploaded, and the only downloads are the model store and, for raw data, pinned model files.

- **Raw data** (*Raw DWI and T1*, the default): see [Raw data](#raw-data).
- **Inputs** (*Maps in UK Biobank space*):
  - FA and MD (DTI), and ICVF, ISOVF and OD (NODDI) maps, any subset (ISOVF needs FA too: it is scored only where FA is a number other than 0), processed as in VoxNorm and on the UK Biobank 2 mm grid (97×115×97);
  - the subject's SynthSeg CSF and white-matter probability maps (`probCSF`, `probWM`) on the same grid, which are required;
  - the subject's age and sex.
- **Models:** a model store in nmzarr format 0.3 (Zarr v3), such as VoxNorm's `models_v03.zarr`. Each voxel and marker has a PCNtoolkit 1.4.0 (fork gdevenyi/PCNToolkit@4219457, not released) Bayesian linear regression:
  - a sinh-arcsinh warp and covariate-dependent noise;
  - cubic B-splines in age and, where they improved the fit, in log CSF and log WM probability;
  - sex, scanner and sequence as batch effects.

  The app refuses a store fitted with any other design.
- **Site:** the subject is scored as VoxNorm's `--mode apply` scores an unknown site: at their sex, and at the store's most common scanner and sequence (for UK Biobank, cheadle and UKB). **Site effects are not removed**; the page says so next to the inputs. With the site's [ComBat models](#combat-models), each map is harmonized before it is scored.
- **Never extrapolated:** an age or tissue probability outside a voxel's training range is scored at the range's nearest end, as VoxNorm does. The log says how many voxels this affected.
- **Output** (maps; for raw data see [Raw data](#raw-data)): on the input's grid:
  - `<MARKER>_zscore.nii.gz`, with NIfTI intent 5 (z-score). Voxels that were not scored are written as 0 ([ADR-0002](docs/adr/0002-missing-voxels-written-as-zero.md)).
  - `<MARKER>_outside_range.nii.gz`, a uint8 mask of the covariates clamped at each voxel (1 age, 2 CSF, 4 WM, summed). It is download only.
- **Display:** colour saturates at |z| = L, 3 by default (as in the proc_nm figures). The **±|z|** box in the viewer toolbar sets L from 0.5 to 20. **Hide CSF** (on by default) hides the voxels where the subject's CSF probability is above 0.5, the ventricles and the CSF around the brain, for every marker; in raw mode the probability is resampled to the view's grid first. **Hide clamped** (off by default) hides the voxels of the shown marker where its CSF or WM probability was clamped (age is not counted), so the voxels hidden differ from marker to marker; in raw mode each marker's clamped mask is resampled to the view's grid as the CSF is, and a view voxel is hidden where more than half of it comes from clamped voxels. The location line names the tissue clamped at the voxel under the crosshair ("CSF clamped", "WM clamped" or "CSF and WM clamped") and says why a voxel is hidden ("hidden (CSF)", "hidden (clamped)"). Downloads keep the true values and every scored voxel.
- **Background (optional):** a T1-weighted or FLAIR image registered to UK Biobank space, at any resolution, shown under the z-map. Over it, each voxel's opacity is min(1, |z|/L), with L the colour limit, so near-normal voxels let the anatomy through; with **From |z|** off (viewer toolbar, top right), the **Overlay** slider sets one opacity for every scored voxel instead. Unscored voxels stay transparent either way. The display is interpolated between the 2 mm voxels; the readout gives each voxel's true z. It is for display only. The app checks that it covers the maps' field of view, not that it is registered.
- **Compute:** one float64 kernel on the CPU ([ADR-0003](docs/adr/0003-cpu-f64-only-gpu-retired.md)). On real subjects, it reproduces VoxNorm's own z-maps voxel for voxel.
- **Command line:** [`@neurodesk/voxnormweb`](../../packages/voxnormweb/README.md) holds the store reader, the CPU kernel and the image I/O this app uses. Its `voxnormweb` command line writes the same z-maps from a local store folder.

Terms are defined in [docs/GLOSSARY.md](docs/GLOSSARY.md).

## Raw data

Drop or pick, in one go or in turn (for example `anat/`, then `dwi/`):

- the DWI series with its `.bval`, `.bvec` and BIDS `.json` (the phase-encoding direction comes from the sidecar, or is entered by hand). There is no readout-time field: the pipeline takes the sidecar's `TotalReadoutTime`, or 0.05 s without one, and gives no warning, because field estimation divides by the readout time and eddy multiplies by it again, so it does not change the maps ([#27](https://github.com/CoBrALab/VoxNormWeb/issues/27));
- a T1-weighted image (`*_T1w`, or the one other image);
- optionally a reverse phase-encoding image: a second, shorter series with its `.bval`, or a BIDS field map `*_epi` (its first volume is the b0). It must have the series' dimensions; it is taken voxel for voxel, as VoxNorm's topup does, and a head moved between the scans is left to B-spline PE-polar's motion estimate.

The viewer shows the T1 as soon as it is uploaded. The page runs [`runRawPipeline`](../../packages/voxnormweb/src/pipeline/index.js) in a worker, with each neurodesk package's browser build as its tools (`src/raw/browser-tools.js`), then scores the maps it makes as in maps mode. Then [`nativeOutputs`](../../packages/voxnormweb/src/pipeline/native.js) (in `src/raw/native-worker.js`) takes the z-maps back to the subject's T1 through the inverse of the registration: affine⁻¹, then the inverse warp, solved per voxel as Greedy's `-iw` does ([#29](https://github.com/CoBrALab/VoxNormWeb/issues/29)).

- **View:** the processed T1 is turned and moved into UKB orientation, without scaling or shear. The rotation is the polar rotation of the 12-dof affine. The translation keeps the brain mask's centre where the affine puts it. The brain keeps its own shape and size. The z-maps are drawn on a 2 mm grid of the same extent: B-spline (order 4), and zero outside the scored region, which is resampled with nearest neighbour so that the B-spline does not overshoot at its edge. The location line gives the true z of the UKB voxel under the crosshair.
- **Downloads, in native space:** they open together in any viewer, with no transform.
  - `<MARKER>_zscore_native.nii.gz`: each z-map at 2 mm on the T1's orientation and extent (z-score intent), interpolated and masked as in the view.
  - `T1_processed_native.nii.gz`: the processed T1 on its own grid, not resampled. It is bias-corrected, denoised and scaled 0 to 100, in `fslreorient2std` axis order.

  There are no out-of-range masks and no UKB-space files.

| Stage | Tools |
|---|---|
| T1 | SynthStrip (no CSF), N4, Rician denoising, SynthSeg (WebGPU) |
| Susceptibility field | B-spline PE-polar with the reverse image (dwi-pepolar: a clean-room estimator of topup's model, Andersson et al. 2003, with its defaults as in the sdc app); otherwise SyN-SDC with the T1, registered with greedy (no distortion prior); or none |
| Eddy currents and motion | shoreline, with the field |
| Fits | DTI (niimath dtifit) and NODDI (AMICO), in BET masks |
| Registration | greedy: FA → T1 rigid, then T1 + FA → UK Biobank affine and deformable |

- **WebGPU** is needed for SynthSeg. Its largest GPU buffer is 288 bytes per padded voxel, so a whole 1 mm head (about 4 GiB) does not fit: SynthSeg runs on a crop around the brain that keeps its 32-voxel grid and intensity rescale, sized to the device's buffer limit. A brain too large even for that is refused right after SynthStrip.
- **Templates:** the four UK Biobank templates VoxNorm registers to ship with the app ([`assets/`](assets/README.md)).
- **Time:** 11 minutes of preprocessing on one ADNI session with a reverse image, in headless Chromium without a GPU, with 8 threads and SynthSeg at the 1.5 mm testing setting (2026-12-16); B-spline PE-polar took 7 s of it. The T1 denoising, the fits and the registration take most of the time. In Node with 8 threads, 24 sessions at once on one node, a session takes 18 minutes with a reverse image and 22 minutes with SyN-SDC (field 17 s and 200 s), with SynthSeg at 1 mm.
- **Advanced settings** (raw mode only): the susceptibility correction (chosen from the files: B-spline PE-polar with a reverse image, otherwise SyN-SDC) and the threads.
- **Threads:** **Advanced settings → Threads** sets how many CPU threads preprocessing may use: 8 by default, or all the threads the browser reports if it reports fewer. The steps run one after another, so each threaded tool gets the whole budget within its own limit ([`src/raw/threads.js`](src/raw/threads.js)): SynthStrip (ONNX Runtime); DenoiseImage, which runs in z-slabs with a 16-slice halo, one single-threaded module per slab, and gives the one-thread result ([`src/raw/denoise-slabs.js`](src/raw/denoise-slabs.js)); B-spline PE-polar (at most 8, as upstream's sdc app); shoreline (at most 8); the NODDI fit's chunk workers; and greedy (its threaded build, at most 8 threads as upstream's greedy app; one thread runs the single-threaded build). SyN-SDC's registrations use the same threaded greedy, and it takes the T1 already N4-corrected and denoised rather than denoising it again. The DTI fit (one niimath dtifit worker), N4 and BET run on one thread (N4: its threaded ITK build depends slightly on the thread count, while one thread matches ANTs byte for byte), as do SyN-SDC's N4 of the mean b0, its field fit and its unwarp; MindGrab's CPU backend (SyN-SDC's EPI mask) sizes its own pool. Every tool but the NODDI workers is WebAssembly with shared memory, which needs cross-origin isolation. Preprocessing does not start without it: N4's module creates shared memory even on one thread. The Pages site is isolated through its service worker.
- **Fidelity:** every step but SynthSeg gives the Node pipeline's output exactly; how the Node pipeline compares with VoxNorm is in [validation/raw-pipeline](../../packages/voxnormweb/validation/raw-pipeline/README.md).
- **Testing settings** (page address, never set by the app): `?synthsegVoxelSize=1.5` runs SynthSeg at 1.5 mm for software WebGPU, whose 1 GiB buffers are too small at 1 mm (its tissue maps do not match VoxNorm's); `?keepIntermediate` downloads every intermediate as one zip.

## Model store

Until a public store is pinned (`DEFAULT_STORE_URL` in `src/config.ts`), choose one under **Normative models**. You can pick a local copy of the store folder, or enter a URL served with HTTP Range requests and CORS:

```bash
node e2e/serve-store.mjs /path/to/models_v03.zarr 8765
```

Only stores at commit-pinned Hugging Face URLs (`https://huggingface.co/…/resolve/<40-hex commit>/…`) are cached in the browser, so a second visit downloads nothing. **Clear cached models** empties that cache.

## ComBat models

A site that has fitted ComBat models with VoxNorm (`voxnorm combat --mode fit`) can use them here, under **Normative models** → **ComBat models**: a local folder or a URL of a folder that holds `<marker>.npz` files (`FA.npz`, `MD.npz`, …). Then choose the scan's **Batch**, one of those the models were fitted on. Every model must have been fitted on it: if one was not, an error under **Batch** names it and nothing runs. The app never uses another batch instead, and keeps the chosen batch when the models are changed. Leave the field empty to score as before.

Each marker's map is harmonized with its model before it is scored, as `voxnorm combat --mode apply` does: `Y_corrected = ((Y − m) / σ − γ*) / δ* · σ + m`, with `m = grand_mean + [age, sex] · beta_bio`, sex 0 for female and 1 for male. Voxels the model leaves out keep their value, and the corrected values are rounded to float32, as VoxNorm writes its matrices. The model's voxels are the store's voxels: both follow `templates/UKB/mask_2mm_voxel_index.parquet`.

The harmonized map is scored as `voxnorm normative --combat` scores it: at `Scanner=Other` and `Sequence=UKB` where the store has those levels, otherwise at the store's most common ones. The UK Biobank store has no `Other`, so it is scored at cheadle and UKB, as VoxNorm's `--mode apply` does.

- A marker without a model is scored uncorrected, and the log says so.
- The outputs are the same files as without ComBat: the z-maps are computed from the harmonized maps, which are not downloaded.
- A model of another format or marker is refused, and nothing runs until it is fixed or removed.
- The log has one line per run: the models, the batch, the markers corrected. The run's provenance records the same, with each model's fit date.

Each model is read once, when chosen. On the UK Biobank grid (304,327 voxels), a model with three batches is about 22 MB to download and takes about 0.2 s to read; the app keeps about 25 MB of it per marker. The correction itself takes about 2 ms per map. Both run on the page's thread: neither is worth a worker.

## Code

The store reader, the CPU kernel, the image I/O and the per-map scoring step are in [`packages/voxnormweb`](../../packages/voxnormweb/README.md), with their tests and the Python oracle. This app adds:

| Path | Role |
|---|---|
| `src/main.ts` | The workflow: maps, covariates, store choice, runs, downloads and automation |
| `src/model-store/persistent-cache.ts` | Cache Storage for stores at commit-pinned Hugging Face URLs, passed to the store reader as its fetch |
| `src/viewer.ts` | NiiVue view of one z-map: CET-D1 at ±L (L = 3 by default, the toolbar's ±\|z\| box), unscored voxels transparent, true-z readout; over a background, alpha modulation by a hidden layer: \|z\| for opacity from \|z\|, the scored mask for uniform opacity |

## Tests

```bash
pnpm test              # Node: response cache, config (no data needed)
pnpm test:e2e          # Chromium on the built app: smoke + the whole UI on a generated store
```

The kernel, store and image I/O tests are in the [package](../../packages/voxnormweb/README.md#tests). The browser tests use its generated store, which has **random** parameters but is written like the real one (sharded, blosc), with maps on its grid in RAS, MINC and LAS layouts.

Tests that need real data skip without it:
- `NMZARR_STORE` points at the real store, and `VOXNORMWEB_E2E_DIR` at the output of `packages/voxnormweb/validation/applyukb_reference.sh` (VoxNorm's own apply-ukb z-maps, one session at a time). With both, `e2e/app.spec.js` runs a whole session through the UI and compares every z-map with VoxNorm's.
