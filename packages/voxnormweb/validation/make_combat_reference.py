"""A committed, data-free reference for applying a ComBat model (issue #41).

Writes a small ComBat model for a simulated marker with VoxNorm's own writer
(src/combat/c01_apply_combat.py save_model, the <marker>.npz that
`voxnorm combat --mode fit` saves), and corrects simulated scans with
VoxNorm's apply_correction, as `voxnorm combat --mode apply` does: float32
matrix, 0 read as missing, written back as float32 with missing as 0.

The model covers a few voxels on purpose: voxels the prior leaves out, voxels
the fit left out (valid_voxels), NaN gamma*/delta* in one batch, and batch
names of different lengths. The scans cover both sexes, every batch and
missing values. The browser's harmonize() must give the same values.

Nothing here comes from UK Biobank, so the output is committed.

Usage, from the repository root, with VoxNorm's env/.venv:
  python -I packages/voxnormweb/validation/make_combat_reference.py [--voxnorm DIR]
"""

import argparse
import importlib.util
import json
import platform
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # python -I leaves the script's folder off sys.path
import nm03  # noqa: E402

MARKER = "FA"
BATCHES = ["siteA", "siteB", "site_C_long"]
BIO_NAMES = ["age", "sex"]


def load_c01(nm_root):
    path = Path(nm_root) / "src" / "combat" / "c01_apply_combat.py"
    spec = importlib.util.spec_from_file_location("c01_apply_combat", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def simulate_model(rng, n_vox):
    """A prior and fitted batch effects shaped like the real ones."""
    grand_mean = rng.uniform(0.2, 0.7, n_vox)
    beta_bio = np.vstack([rng.normal(-0.002, 0.001, n_vox), rng.normal(0.0, 0.01, n_vox)])
    sigma = rng.uniform(0.02, 0.08, n_vox)
    prior_valid = np.ones(n_vox, dtype=bool)
    prior_valid[[3, 17]] = False
    valid_voxels = prior_valid.copy()
    valid_voxels[[8, 30]] = False  # left out by the fit (too few controls)
    n_batch = len(BATCHES)
    gamma_star = rng.normal(0.0, 0.5, (n_batch, n_vox))
    delta_star = rng.uniform(0.7, 1.4, (n_batch, n_vox))
    gamma_star[:, ~valid_voxels] = np.nan
    delta_star[:, ~valid_voxels] = np.nan
    # One batch with no estimate at a few valid voxels: gamma* 0, delta* 1 there.
    gamma_star[1, [5, 6]] = np.nan
    delta_star[1, [6, 7]] = np.nan
    prior = dict(
        grand_mean=grand_mean,
        beta_bio=beta_bio,
        sigma=sigma,
        valid=prior_valid,
        bio_names=BIO_NAMES,
        boundaries=[(0, n_vox // 2), (n_vox // 2, n_vox)],
        n_voxels=n_vox,
        n_chunks=2,
    )
    return prior, gamma_star, delta_star, valid_voxels


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    nm03.add_voxnorm_option(ap)
    ap.add_argument("--voxels", type=int, default=40)
    ap.add_argument("--seed", type=int, default=20261214)
    ap.add_argument("--out", type=Path, default=HERE.parent / "test/reference/combat")
    args = ap.parse_args()
    nm_root = nm03.use_voxnorm(args.voxnorm)
    c01 = load_c01(nm_root)
    rng = np.random.default_rng(args.seed)
    n_vox = args.voxels

    prior, gamma_star, delta_star, valid_voxels = simulate_model(rng, n_vox)
    n_batch = len(BATCHES)
    args.out.mkdir(parents=True, exist_ok=True)
    model_file = args.out / f"{MARKER}.npz"
    c01.save_model(
        str(model_file), MARKER, prior, np.array(BATCHES), gamma_star, delta_star, valid_voxels,
        eb_params={b: (0.0, 1.0, 1.0, 1.0) for b in range(n_batch)},
        n_hc_by_batch=np.full(n_batch, 10),
        all_cls=np.where(valid_voxels, 0, 1).astype(np.int8),
        batch_cls=np.zeros((n_batch, n_vox), dtype=np.int8),
        info=dict(min_per_batch_hc=5, eb_iter=100, eb_tol=1e-4, hc_one_per_subject="oldest",
                  priors_dir="simulated", demographics="simulated", n_scans=30, n_adaptation=30),
    )
    # What --mode apply reads back.
    model = c01.load_model(str(model_file), MARKER)

    scans = [
        {"age": 64.5, "sex": "female", "batch": "siteA"},
        {"age": 71.0, "sex": "male", "batch": "siteB"},
        {"age": 55.25, "sex": "female", "batch": "site_C_long"},
        {"age": 80.0, "sex": "male", "batch": "siteA"},
        {"age": 47.0, "sex": "male", "batch": "siteB"},
    ]
    demo = {
        "age": np.array([s["age"] for s in scans]),
        "sex": np.array([0.0 if s["sex"] == "female" else 1.0 for s in scans]),
    }
    covars = np.column_stack([demo[name] for name in model["prior"]["bio_names"]])
    unique_batches, B = c01.build_batch_dummy(np.array([s["batch"] for s in scans]))
    gamma, delta, _, _ = c01.subset_model_batches(model, [str(b) for b in unique_batches])

    Y = (model["prior"]["grand_mean"][None, :] + rng.normal(0, 0.05, (len(scans), n_vox))).astype(np.float32)
    Y[0, [2, 9]] = 0  # missing (outside the scan's mask)
    Y[3, 5] = 0
    given = Y.copy()
    Y[Y == 0] = np.nan
    prior = model["prior"]
    c01.apply_correction(Y, covars, prior["beta_bio"], prior["grand_mean"], prior["sigma"],
                         np.zeros(len(scans), dtype=bool), B, gamma, delta,
                         model["valid_voxels"], prior["boundaries"])
    Y[np.isnan(Y)] = 0.0

    commit = subprocess.run(["git", "-C", str(nm_root), "rev-parse", "HEAD"],
                            capture_output=True, text=True).stdout.strip() or None
    doc = {
        "source": {
            "data": "simulated; no UK Biobank or subject data",
            "oracle": "VoxNorm src/combat/c01_apply_combat.py: save_model writes the model, "
            "load_model reads it back, apply_correction corrects the scans",
            "voxnorm_commit": commit,
            "python": platform.python_version(),
            "numpy": np.__version__,
            "seed": args.seed,
            "command": "python -I packages/voxnormweb/validation/make_combat_reference.py",
        },
        "marker": MARKER,
        "model": model_file.name,
        "batches": BATCHES,
        "n_vox": n_vox,
        "scans": [
            {**scan, "y": [float(v) for v in given[i]], "expected": [float(v) for v in Y[i]]}
            for i, scan in enumerate(scans)
        ],
    }
    out = args.out / "reference.json"
    out.write_text(json.dumps(doc, indent=1, allow_nan=False) + "\n")
    changed = int(np.sum(given != Y))
    print(f"wrote {model_file} ({model_file.stat().st_size} bytes) and {out}: {changed} values corrected")


if __name__ == "__main__":
    main()
