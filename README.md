# VoxNormWeb

VoxNormWeb scores one person's diffusion microstructure maps (FA and MD from DTI; ICVF, ISOVF and OD from NODDI) against the voxelwise normative models of the UK Biobank population trained in [VoxNorm](https://github.com/CoBrALab/VoxNorm), and writes a z-score map for each.

- **In the browser**, from raw DWI and T1 scans: <https://cobralab.github.io/VoxNormWeb/>. Everything runs on your computer; nothing you give it is uploaded.
- **On the command line**, from maps already in UK Biobank space: `voxnormweb`, in [`packages/voxnormweb`](packages/voxnormweb/README.md).

The z-scores match VoxNorm's own `--mode apply` z-maps voxel for voxel. The app reproduces VoxNorm's preprocessing with tools that run in the browser; how close it comes is on the [results page](docs/results.md).

There is no public model store yet: the UK Biobank-derived store is not cleared for redistribution. Until it is, you need your own copy.

## Documentation

All of it is in [docs/](docs/README.md). To start:

- [Tutorial: score your first maps on the command line](docs/tutorials/score-maps.md), with example data anyone can make.
- [Tutorial: score a raw session](docs/tutorials/score-raw-session.md).
- [How-to guides](docs/README.md#how-to-guides), [reference](docs/README.md#reference) and [explanation](docs/README.md#explanation).
- [CONTRIBUTING.md](CONTRIBUTING.md) to change the code.

## This repository

The app ([`apps/voxnormweb`](apps/voxnormweb/README.md)) and its package ([`packages/voxnormweb`](packages/voxnormweb/README.md)) are laid out exactly as they will sit in [neurodesk/webapps](https://github.com/neurodesk/webapps). This repository adds what they need to build and test against the real upstream code: upstream as a submodule (`vendor/webapps`), the changes the app makes upstream (`upstream/registry.patch`), and the scripts that link and export them (`tools/`). See [Architecture](docs/explanation/architecture.md#the-repository-around-the-app) and [Maintaining the upstream link](docs/maintaining-upstream.md).

Quick start for developers (details in [CONTRIBUTING.md](CONTRIBUTING.md#set-up)):

```bash
git clone --recurse-submodules https://github.com/CoBrALab/VoxNormWeb.git && cd VoxNormWeb
bash tools/link-upstream.sh
pnpm test
pnpm dev        # http://localhost:5173/voxnormweb/
```

## Data

The model store, the parity fixtures and the reference z-maps derive from UK Biobank or from subjects. None of them is in this repository, and none may be committed. The one exception is the four UK Biobank templates that raw mode registers to ([`apps/voxnormweb/assets/`](apps/voxnormweb/assets/README.md)): their redistribution with the app was confirmed with UK Biobank. The tests that need real data skip without it, and the committed tests use generated stores and VoxNorm's fits to simulated data.

## Licence

MIT; see [LICENSE](LICENSE). The licence does not cover the model store or the parity fixtures, which derive from UK Biobank data and are not distributed with this repository, nor the UK Biobank templates in `apps/voxnormweb/assets/`.
