# Maintaining the upstream link

VoxNormWeb is developed here and will be contributed to [neurodesk/webapps](https://github.com/neurodesk/webapps). This page is for maintainers. It covers how this repository builds against upstream, how to move to a newer upstream commit, and how to make the upstream pull request. Why the repository is laid out this way is in [Architecture](explanation/architecture.md#the-repository-around-the-app).

## How the link works

- `vendor/webapps` is upstream as a Git submodule. The commit it is pinned to is recorded in this repository's tree (`git ls-tree HEAD vendor/webapps`).
- `upstream/registry.patch` is everything the app changes upstream outside `apps/voxnormweb` and `packages/voxnormweb`: the registry and app-information entries, the standalone exception for the command line, the offline-executables row, the offline-asset entries, the e2e test-data entries, the changeset, and the `REQUIRED_METHODS` entry of upstream's app-information test.
- `tools/link-upstream.sh` checks the patch, resets `vendor/webapps` if another version of it is applied, updates the submodule, applies the patch, installs upstream with its frozen lockfile, symlinks `apps/*` and `packages/*` into `vendor/webapps`, and installs this workspace. It discards edits in `vendor/webapps`.

## Move to a newer upstream commit

Upstream often changes the files the patch touches, because every new app appends to the same registry files. Expect to rebuild the patch.

1. Undo the applied patch, then fetch and check out the new commit in the submodule:

   ```bash
   git -C vendor/webapps checkout -- .
   git -C vendor/webapps clean -fd -- .changeset
   git -C vendor/webapps fetch origin
   git -C vendor/webapps checkout <commit>
   ```

   Pin to a merge commit on upstream's `main`, not to a branch tip, so the pin stays reachable.
2. Stage the new pin **before** running `link-upstream.sh`. Otherwise `git submodule update --init` resets the submodule to the old pin:

   ```bash
   git add vendor/webapps
   ```

3. Check whether the patch still applies:

   ```bash
   git -C vendor/webapps apply --check ../../upstream/registry.patch
   ```

   If it applies, go to step 5.
4. If it does not, rebuild it:
   1. In a scratch checkout of the **old** pin, apply the old patch, so you have the old patched files.
   2. In `vendor/webapps` at the new pin, copy each VoxNormWeb entry from the old patched files into the new files, in the same place. Write JSON files back with the same formatting (two-space indent, non-ASCII characters kept as they are).
   3. Stage the changes in `vendor/webapps` and write the patch from them:

      ```bash
      git -C vendor/webapps add -A registry docs scripts test .changeset
      git -C vendor/webapps diff --cached > upstream/registry.patch
      git -C vendor/webapps reset
      ```

   4. Keep each hunk's context lines, including closing `]` and `}` in JSON hunks: without them the patch can apply in the wrong place.
5. Check the new pin (below), then commit the pin and the patch together, with a subject that names the upstream commit, for example `Pin webapps to neurodesk/webapps#1172's merge commit (a7ab259a0)`.

## Check a new pin

```bash
bash tools/link-upstream.sh
git -C vendor/webapps apply --check -R ../../upstream/registry.patch   # the patch is applied
(cd vendor/webapps && node --test test/app-information.test.mjs)
pnpm test
pnpm --filter voxnormweb build
pnpm --filter voxnormweb test:e2e
```

Also check that the JSON and YAML files the patch touches still parse. If the pin moves a neurodesk tool package that the raw pipeline uses (SynthSeg, greedy, shoreline, noddi, pepolar, sdc and the others in `apps/voxnormweb/package.json`), the raw pipeline's output can change: run it on real sessions and compare with VoxNorm (see [CONTRIBUTING.md](../CONTRIBUTING.md#test-your-change)).

Check the submodule's state with `git status -s` in the root and in `vendor/webapps`. After `link-upstream.sh`, `vendor/webapps` shows the patched files as modified, and the root shows ` m vendor/webapps`: that is expected.

## Change a Rust or WebAssembly package upstream

When a change belongs in a neurodesk tool package (for example greedy-rs or shoreline), make it in a fork of neurodesk/webapps and open a pull request there. In that checkout, before you push, in the Rust crate:

```bash
cargo fmt --check
cargo clippy --all-targets -- -D warnings
```

Then rebuild and test the package:

- Packages whose WebAssembly is not committed (`@neurodesk/greedy`, `@neurodesk/shoreline`, `@neurodesk/pepolar`): `pnpm --filter @neurodesk/<package> run build:wasm`, then `pnpm --filter @neurodesk/<package> test`.
- Packages that commit their `.wasm` (such as `@neurodesk/noddi` and `@neurodesk/sdc`): also `pnpm --filter @neurodesk/<package> run check:wasm`, which rebuilds the WebAssembly in a scratch folder and fails unless it equals the committed binary.

Once it is merged upstream, move the pin to its merge commit as above.

## Make the upstream pull request

```bash
git -C vendor/webapps worktree add --detach /path/to/webapps-upstream origin/main
bash tools/export-upstream.sh /path/to/webapps-upstream
cd /path/to/webapps-upstream
pnpm test:contracts && pnpm --filter voxnormweb build && pnpm --filter @neurodesk/voxnormweb test
```

Put the worktree outside this repository. `git -C` reads relative paths from `vendor/webapps`, so give an absolute path. `export-upstream.sh`:

- copies `apps/voxnormweb` and `packages/voxnormweb` as real folders, from the **committed** files only (`git archive HEAD`), so no local data can leak: commit first;
- applies `upstream/registry.patch`;
- regenerates `pnpm-lock.yaml`, which belongs in the upstream pull request. The patch does not carry the lockfile, because its entries depend on the upstream commit.

The upstream pull request is that tree's diff, lockfile included.

Still to do before the upstream pull request:

- if upstream asks for an example: a pinned raw session (T1 and DWI) in a new `apps/voxnormweb/examples.json`, locked with `scripts/lock-example-assets.mjs`, and the example selector back in the Input section;
- the public store (below);
- move the four UK Biobank templates to the `neurodeskorg/webapps` Hugging Face dataset, as upstream keeps large assets there;
- then `pnpm audit:interfaces`, `pnpm test:mobile` and `pnpm test:interface-workflows`.

## Publish the model store

Only once its redistribution is cleared:

1. Run `python -I packages/voxnormweb/scripts/prepare_store_release.py --store STORE --out OUT`, with any Python that has zarr 3 (such as VoxNorm's step-4 environment). It copies the store to `OUT` and writes `models/voxnormweb.manifest.json` (each file's size and SHA-256). It uploads nothing.
2. Upload `OUT` to the `neurodeskorg/webapps` Hugging Face dataset, and note the commit of that upload.
3. Run the script again with `--base-url` set to the pinned resolve URL (`https://huggingface.co/datasets/<repo>/resolve/<commit>/<path>/`). It refuses an `--out` that exists, so remove `OUT` first, or give a new `--out`. The rerun rewrites the manifest with that base URL.
4. Set `DEFAULT_STORE_URL` in `apps/voxnormweb/src/config.ts` to the same URL.
5. In `upstream/registry.patch`, set the app's `model_manifest` to the manifest's path in the repository, `models/voxnormweb.manifest.json` (as other apps' entries do), not to the URL. Rebuild the patch as above.

With a public store come the packaged command line (`release.json`, the `voxnormweb-native.yml` workflow and a `download-models` command).

## The GitHub Pages site

`.github/workflows/deploy-pages.yml` builds and deploys the app to <https://cobralab.github.io/VoxNormWeb/> on every push to `main`, and on manual runs. It needs **Settings → Pages → Build and deployment → Source: GitHub Actions**, set once on the repository.

To build the same bundle locally:

```bash
bash tools/build-pages.sh
```

It builds with `WEBAPPS_BASE_PATH=/VoxNormWeb/`, adds `.nojekyll`, turns off Neurodesk's analytics script for this copy, points the shell's links at Neurodesk and this repository, and runs `tools/version-shell.mjs`. That script moves the shell's fixed-name files into `shell-<hash>/`, named after their content, and points `index.html` at it. GitHub Pages lets browsers keep each file for 10 minutes on its own clock, so with fixed names a visit just after a deploy could mix two builds' shell files.

The workflow's last job, `verify`, fetches every built file from the live site, with compression and past the caches, and fails if one is missing, empty or different. If it fails, rerun the workflow once before you look further: the CDN can lag. To check the live site by hand, use `curl --compressed`: GitHub's CDN has served empty bodies to requests without `Accept-Encoding`.
