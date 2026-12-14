# shellcheck shell=bash
# Sourced by score.sh and score_all.sh: sets python to VoxNorm's env/.venv Python.
# NM_PYTHON (a path or a command on PATH), else VOXNORM's, else the VoxNorm checkout next
# to this repository. Expects here (this folder) to be set.
if [[ -z ${NM_PYTHON:-} && -z ${VOXNORM:-} && -n ${NM_PIPELINE:-} ]]; then
  echo "Error: NM_PIPELINE was renamed to VOXNORM; update your environment." >&2
  exit 1
fi
python=${NM_PYTHON:-${VOXNORM:-${here}/../../../../../VoxNorm}/env/.venv/bin/python}
[[ -x ${python} ]] || command -v "${python}" >/dev/null 2>&1 || {
  echo "Error: no VoxNorm Python at ${python} (set VOXNORM or NM_PYTHON; nm_pipeline was renamed to VoxNorm)" >&2
  exit 1
}
