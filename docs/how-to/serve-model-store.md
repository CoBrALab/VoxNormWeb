# How to choose and serve a model store

The app and the command line score against a model store in nmzarr format 0.3, such as VoxNorm's `models_v03.zarr`. There is no public store yet: the UK Biobank-derived store is not cleared for redistribution. Until it is, you give the app your own copy. This guide shows the ways to do that.

| You have | Use |
|---|---|
| The store on the same computer as the browser | [a local folder](#from-a-local-folder) |
| The store on a computer you can run Node on, and want to give it by URL | [`serve-store.mjs`](#from-your-own-computer-by-url) |
| A web host for the store | [an HTTPS URL](#from-a-web-host) |
| The command line | `--store` with the folder ([command line reference](../reference/command-line.md)) |

## From a local folder

1. Under **Normative models**, click **Choose a local model store folder**.
2. Choose the store's top folder: the one that holds `zarr.json` and one folder per marker.
3. Confirm that the site may read the files.

The page reads the files in place. It reads each marker's models block by block, and does not copy the store.

The last store you give wins: choosing a folder clears **Model store URL**, and entering a URL replaces the folder.

## From your own computer, by URL

Use this when the browser cannot read the folder directly, for example in automation, or when you test a URL setup.

```bash
node apps/voxnormweb/e2e/serve-store.mjs /path/to/models_v03.zarr 8765
```

Then enter `http://127.0.0.1:8765/` in **Model store URL**. The page on GitHub Pages is served over HTTPS, and browsers let an HTTPS page read `http://127.0.0.1`, but not other plain-HTTP hosts.

`serve-store.mjs` serves the folder with what the store reader needs: HTTP Range requests, suffix ranges and CORS. Do not use `python -m http.server`: it ignores Range, and shard reads fail.

## From a web host

Put the store folder on any HTTPS host that:

- answers HTTP Range requests, including suffix ranges (`Range: bytes=-N`), with `206 Partial Content`;
- sends CORS headers that allow the page's origin, allow the `Range` request header and expose `Content-Range` and `Content-Length`.

Enter the URL of the store's top folder in **Model store URL**, for example `https://example.org/models_v03.zarr`.

## Keep the store in the browser's cache

The app caches a store in the browser only when its URL is pinned to a Hugging Face commit:

```text
https://huggingface.co/datasets/<owner>/<repo>/resolve/<40-hex commit>/…
```

Such a URL cannot change, so a second visit downloads nothing. Any other URL (your own server, or `resolve/main`) can change under the same address, and mixing old and new chunks would give wrong z-scores with no error, so the app never caches it.

To empty the cache, click **Clear cached models** under **Normative models**.

## Publish the store

Only once its redistribution is cleared:

1. Run `python -I packages/voxnormweb/scripts/prepare_store_release.py --store STORE --out OUT`. It copies the store and writes `models/voxnormweb.manifest.json` (each file's size and SHA-256). It uploads nothing.
2. Upload `OUT` to the `neurodeskorg/webapps` Hugging Face dataset.
3. Run the script again with `--base-url` set to the pinned resolve URL.
4. Set `DEFAULT_STORE_URL` in `apps/voxnormweb/src/config.ts`, and `model_manifest` in `upstream/registry.patch`, to that URL.

## If the store does not open

See [Troubleshooting](troubleshoot.md#the-model-store-does-not-open).
