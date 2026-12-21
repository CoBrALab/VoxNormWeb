# Architecture

VoxNormWeb is a static web page and a command line that share one package. Everything that decides a z-score lives in the package; the page adds the interface, the workers and the browser's tools. This page explains how the parts fit together and why they are split the way they are.

## The parts

```mermaid
flowchart LR
  subgraph page["Page (apps/voxnormweb/src)"]
    main["main.ts<br/>inputs, store, runs, downloads"]
    viewer["viewer.ts<br/>NiiVue view"]
    cache["model-store/persistent-cache.ts<br/>Cache Storage"]
  end
  subgraph workers["Workers (apps/voxnormweb/src/raw)"]
    rawworker["worker.js<br/>runRawPipeline"]
    tools["browser-tools.js<br/>neurodesk WebAssembly tools,<br/>SynthSeg on WebGPU"]
    native["native-worker.js<br/>nativeOutputs"]
  end
  subgraph pkg["@neurodesk/voxnormweb (packages/voxnormweb/src)"]
    store["model-store/<br/>nmzarr reader"]
    kernel["predictor/kernel.js<br/>float64 z-scores"]
    score["score.js<br/>scoreMap"]
    image["subject-image/<br/>grid matching, NIfTI"]
    combat["combat/"]
    pipeline["pipeline/<br/>raw DWI + T1"]
    nodejs["node.js<br/>scoreFiles"]
  end
  cli["bin/voxnormweb.js"]
  storefiles[("model store<br/>folder or URL")]

  main -->|maps| score
  main -->|raw files| rawworker
  rawworker --> pipeline
  pipeline -->|RawTools| tools
  rawworker -->|UK Biobank-space maps| main
  main -->|z-maps| native
  native --> pipeline
  main --> viewer
  score --> image
  score --> combat
  score --> kernel
  score --> store
  main --> cache
  store -.->|"fetch, injected by the page"| cache
  store --> storefiles
  cli --> nodejs --> score
```

### Preprocessing

The raw files go to `worker.js`, which runs `runRawPipeline` off the page. The pipeline does not import any tool. It takes a `RawTools` object, and `browser-tools.js` builds it from the neurodesk packages' browser builds: SynthStrip on ONNX Runtime, N4, DenoiseImage, SynthSeg on WebGPU, BET, B-spline PE-polar, Synb0-DisCo or SyN-SDC, shoreline, the DTI and NODDI fits, and greedy. Several of these start workers of their own (the denoising slabs, the NODDI chunks, the DTI fit).

Cancelling terminates the worker, and with it every worker it started.

### Scoring

The pipeline returns the maps in UK Biobank space, with the tissue maps. The page opens the store and, for each map, calls `scoreMap`. `scoreMap` matches the map to the store's grid through the affines, harmonizes it if ComBat models are given, streams the marker's voxel models block by block from the store, scores each voxel with the float64 kernel, and writes the z-map on the map's own grid.

The page also passes the store reader its `fetch`: for a store at a commit-pinned Hugging Face URL, that `fetch` goes through Cache Storage (`persistent-cache.ts`). The package itself has no cache and no dependency on the app.

Scoring runs on the page's thread. It yields between blocks, so the page stays responsive and **×** can cancel it. A marker takes a few seconds, mostly spent reading the store, so a worker would add copying for no gain.

Last, `native-worker.js` runs `nativeOutputs`, which takes the z-maps back to the subject's T1 through the inverse of the registration, for the view and the downloads.

For the fast browser tests, the testing setting `?preprocessed=<url>` replaces the preprocessing with files read from a folder, and the rest of the run is unchanged ([testing settings](../how-to/set-threads-and-testing-settings.md#skip-the-preprocessing-testing-only)).

### The command line

`bin/voxnormweb.js` parses the options and calls `scoreFiles` (`node.js`), which opens a local store folder and calls the same `scoreMap` for each map. So the command line's z-maps are the app's, byte for byte before compression.

### The Node pipeline

`packages/voxnormweb/validation/raw-pipeline/run.mjs` runs the same `runRawPipeline` in Node, with `node-tools.mjs` as its `RawTools`. This is how the raw pipeline is validated against VoxNorm on many sessions at once, and how a browser run is checked against Node.

## Why it is split this way

- **One kernel, one scoring step.** The app and the command line call the same `scoreMap`, so there is one implementation to check against VoxNorm ([ADR-0003](../../apps/voxnormweb/docs/adr/0003-cpu-f64-only-gpu-retired.md)).
- **Injected tools.** Because `runRawPipeline` takes its tools as an argument, the pipeline code that runs in the browser is the code that runs in the validation. The only difference between a browser run and a Node run is the tool builds. In the browser, SynthSeg also runs on a crop and with the GPU's arithmetic.
- **The science is in the package, not the app.** The package has no DOM code, so it can be tested in Node without a browser, and other apps can use it.
- **Plain JavaScript with `.d.ts` files.** The package runs in Node and in Vite without a build step, and the `.d.ts` files give the app's TypeScript its types.
- **Streaming the store.** One marker's parameters are about 790 MB of precision matrices alone, too much to hold in a browser tab. The reader fetches 16,384 voxels at a time, by HTTP Range request or from a local folder.

## The repository around the app

The app and the package are laid out as they will sit in [neurodesk/webapps](https://github.com/neurodesk/webapps): `apps/voxnormweb/` and `packages/voxnormweb/`. They use upstream's shared components, theme, build scripts and test helpers, and the neurodesk tool packages.

- `vendor/webapps/` is upstream as a Git submodule, pinned to one commit.
- `tools/link-upstream.sh` applies `upstream/registry.patch` to it (the app's registry entries and other changes outside the app's folders), symlinks the app and package into it, and installs both workspaces.
- `scripts`, `site`, `test-utils` and `eslint.config.js` at the root are symlinks into `vendor/webapps`, so the app's `../../…` paths resolve as they will upstream.
- `tools/export-upstream.sh` makes the tree of the upstream pull request.

[Maintaining the upstream link](../maintaining-upstream.md) has the procedures.

## The deployed site

`.github/workflows/deploy-pages.yml` builds the app on every push to `main` and deploys it to <https://cobralab.github.io/VoxNormWeb/>. The site is static. A service worker (`coi-serviceworker.js`, from upstream's theme) makes the page cross-origin isolated, which the WebAssembly tools' shared memory needs. The shell's files are moved into a folder named after their content (`tools/version-shell.mjs`), so a visit just after a deploy never mixes two builds. The workflow's last job fetches every built file from the live site and fails if one is missing or differs.
