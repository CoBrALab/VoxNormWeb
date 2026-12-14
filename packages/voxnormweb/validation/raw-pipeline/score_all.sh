#!/bin/bash
# Scores every finished raw-pipeline run in <runs dir> against VoxNorm (score.sh), then
# writes the cohort report (report.py).
#   score_all.sh <runs dir> <VoxNorm results dir> <VoxNorm dwi results root> <cohort dir>
# <cohort dir> holds demographics.tsv and inputs.tsv. NMZARR_STORE and VOXNORM as score.sh.
# demographics.tsv's sex column takes F/female/0 or M/male/1, in any case; a session with any
# other value is skipped.
set -euo pipefail
if [[ -n ${NM_PIPELINE:-} && -z ${VOXNORM:-} ]]; then
  echo "Error: NM_PIPELINE was renamed to VOXNORM; update your environment." >&2
  exit 1
fi
runs=$1 nm=$2 dwiroot=$3 cohort=$4
here=$(cd "$(dirname "$0")" && pwd)
# VoxNorm checkout (VOXNORM, else next to this repository) and its Python environment.
python=${NM_PYTHON:-${VOXNORM:-${here}/../../../../../VoxNorm}/env/.venv/bin/python}
[[ -x ${python} ]] || {
  echo "Error: no VoxNorm Python at ${python} (set VOXNORM or NM_PYTHON; nm_pipeline was renamed to VoxNorm)" >&2
  exit 1
}
# Read from fd 3, so score.sh cannot eat the list, and keep a last line with no newline.
{
  read -r -u 3 _header
  while IFS=$'\t' read -r -u 3 id tp age sex _ || [[ -n "${id}" ]]; do
    [[ -n "${id}" ]] || continue
    run=${runs}/${id}_${tp}
    [ -f "${run}/run.json" ] || { echo "${id}_${tp}: no run"; continue; }
    [ -f "${run}/compare.json" ] && continue
    case "${sex,,}" in
      f | female | 0) s=female ;;
      m | male | 1) s=male ;;
      *) echo "${id}_${tp}: sex '${sex}' is not F/female/0 or M/male/1; skipped"; continue ;;
    esac
    "${here}/score.sh" "${run}" "${nm}/${id}/${tp}" "${dwiroot}/${id}/${tp}/dwi" "${age}" "${s}" > "${run}/compare.txt" 2>&1 || echo "${id}_${tp}: scoring failed (see compare.txt)"
  done
} 3< "${cohort}/demographics.tsv"
"${python}" -I "${here}/report.py" "${runs}" "${cohort}/inputs.tsv"
