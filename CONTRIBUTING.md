# Contributing to VoxNormWeb

This guide is for people who change the code or the docs: how to set up, how a change goes from a branch to `main`, which tests to run, and the rules on data. How the parts fit together is in [Architecture](docs/explanation/architecture.md).

## Set up

You need:

- Git, and Node 22.12 or later with corepack. pnpm 11.7 is pinned in `package.json`; corepack installs it.
- For raw mode's WebAssembly (shoreline, B-spline PE-polar and threaded greedy, which upstream does not commit): Rust with the `nightly-2025-11-15` toolchain, its `rust-src` component and the `wasm32-unknown-unknown` target, and `wasm-pack` 0.13.1, `wasm-opt` and `wasm-bindgen-cli`. `pnpm dev` and `pnpm build` build them whenever their `wasm/` folders are missing, so on a fresh clone both need Rust, in maps mode too. The deploy workflow (`.github/workflows/deploy-pages.yml`) installs the same versions. Without Rust, `pnpm test`, the package and the command line still work; to run the app, copy those three `wasm/` folders (`vendor/webapps/packages/{shoreline,pepolar,greedy}/wasm`) from a checkout that has them.

Then:

```bash
git clone --recurse-submodules https://github.com/CoBrALab/VoxNormWeb.git
cd VoxNormWeb
bash tools/link-upstream.sh   # applies the registry patch, links the app and package into vendor/webapps, installs
pnpm test                     # the Node tests: should pass with no data
pnpm dev                      # http://localhost:5173/voxnormweb/
node packages/voxnormweb/bin/voxnormweb.js self-check
```

Run `bash tools/link-upstream.sh` again after you pull a change to `vendor/webapps` or `upstream/registry.patch`. It is safe to run any time. It resets `vendor/webapps` first if an older patch is applied there, so do not keep your own edits in `vendor/webapps`.

If `pnpm build` fails with `ENOTEMPTY` on a network file system, remove `apps/voxnormweb/dist` and try again.

## Where things are

| Path | What |
|---|---|
| `apps/voxnormweb/` | The web app: page, viewer, raw-mode workers, browser cache, browser tests, glossary and ADRs |
| `packages/voxnormweb/` | `@neurodesk/voxnormweb`: store reader, kernel, image I/O, ComBat, scoring, raw pipeline, command line, tests and the Python oracle (`validation/`) |
| `vendor/webapps/` | `neurodesk/webapps` as a submodule, pinned to a commit |
| `upstream/registry.patch` | What the app changes upstream outside its two folders |
| `tools/` | Upstream linking and export, the Pages build, the deploy check, the docs check |
| `docs/` | These docs |
| `benchmark/` | A historical benchmark of the 0.1 store; it no longer runs |

`scripts`, `site`, `test-utils` and `eslint.config.js` at the root are symlinks into `vendor/webapps`.

## Make a change

1. **Start from an issue.** Open one, or comment on an existing one, so the change and its scope are agreed before the work.
2. **Branch from `main`.** One branch per change, named for what it does (`combat-models`, `fix/reverse-pe-dwi`). Never commit to `main` directly.
3. **Keep the change small** enough to review in one sitting. Split large work into a chain of pull requests.
4. **Commit** with a subject that says what the commit does, in the imperative and in plain words, for example `Require the batch in every ComBat model, with an error beside Batch`. Name the issue when there is one: `Hide clamped: resample the mask in raw mode (#39)`.
5. **Run the tests** that cover your change (see below), and update the docs it affects.
6. **Open a pull request** against `main`. In its description, say what changed and why, link the issue (`Closes #39`), and list the tests you ran with their results. There is no CI on pull requests, so this list is how the reviewer knows what was tested.
7. **Address the review** in new commits on the same branch. Do not force-push a branch that is under review unless the reviewer asks.
8. **Merge** with a merge commit once it is approved, then delete the branch. Every push to `main` deploys the site, so `main` must always work.

## Test your change

| You changed | Run |
|---|---|
| Anything | `pnpm test` (root): the package's and the app's Node tests and the type check |
| The docs | `pnpm check:docs` |
| The kernel, the store reader or the scoring | `pnpm test`, then locally with data: the fixtures and tier 1 (`NMZARR_STORE`, `VOXNORMWEB_E2E_DIR`) |
| The page or the viewer | `pnpm test` and `pnpm --filter voxnormweb test:e2e` (the smoke, synthetic and ComBat specs need no data) |
| The raw pipeline (preprocessing, registration, fits) | `pnpm test`, then the raw pipeline on real sessions in Node (`validation/raw-pipeline/`), compared with VoxNorm stage by stage. Update the [results](docs/results.md) and issue [#21](https://github.com/CoBrALab/VoxNormWeb/issues/21). |
| Raw mode's browser wiring (`apps/voxnormweb/src/raw/`) | the above, then `e2e/raw.spec.js` on one real session |
| `vendor/webapps` or `upstream/registry.patch` | [Maintaining the upstream link](docs/maintaining-upstream.md#check-a-new-pin) |

Prefer the quick tests on simulated data for changes to the interface. Keep the long runs on real data for changes to the science, and say in the pull request when you ran them. Every test, and the data it needs, is in [Tests and their environment](docs/reference/test-environment.md).

## Data rules

The repository is public.

- **Never commit** the model store, the parity fixtures (`packages/voxnormweb/test/fixtures/`), reference z-maps, subject sessions, or anything made from them. They derive from UK Biobank or from subjects. The `.gitignore` covers the usual paths; check `git status` before every commit.
- The one exception is the four UK Biobank templates in `apps/voxnormweb/assets/`, whose redistribution with the app was confirmed with UK Biobank.
- **Do not name sessions or subjects** in code, issues, pull requests or docs. Call them "session A", or give counts.
- **Do not write cluster paths** or other local paths into committed files. Use the environment variables in [Tests and their environment](docs/reference/test-environment.md).
- Committed references (`packages/voxnormweb/test/reference/`) come from simulated data only, made by the scripts in `packages/voxnormweb/validation/`.

## Write the docs

The docs follow [Diátaxis](https://diataxis.fr/): tutorials to learn, how-to guides for tasks, reference for facts, explanation for understanding. Put new content in the page of the right kind (see [docs/README.md](docs/README.md)), and link to other pages rather than repeating them.

- Use the terms of the [glossary](apps/voxnormweb/docs/GLOSSARY.md).
- Write short sentences in plain English. Name the controls as the page labels them, in bold.
- Put numbers that a run measures in [docs/results.md](docs/results.md), with their date, and link to them.
- Record a design decision with alternatives as an ADR in `apps/voxnormweb/docs/adr/`.
- Every file under `apps/voxnormweb/` and `packages/voxnormweb/` is exported upstream, including their READMEs (`apps/voxnormweb/README.md`, `apps/voxnormweb/assets/README.md`, `packages/voxnormweb/README.md`, `packages/voxnormweb/validation/raw-pipeline/README.md`), the glossary and the ADRs. Link from them to `docs/` with full `https://github.com/CoBrALab/VoxNormWeb/blob/main/…` URLs, so the links also work there.
- Run `pnpm check:docs`. It checks every relative link and anchor, every link to this repository's files on GitHub, and that the command line reference shows the current `--help`.

## Licence

By contributing, you agree that your contribution is licensed under the [MIT licence](LICENSE).
