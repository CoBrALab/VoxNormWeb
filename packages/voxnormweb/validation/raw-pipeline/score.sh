#!/bin/bash
# Scores one raw-pipeline run and VoxNorm's own UKB maps for the same session with the
# same CLI (tier 1 showed the CLI reproduces VoxNorm's z exactly), then compares them.
#   score.sh <run dir> <VoxNorm session results dir> <VoxNorm dwi dir> <age> <female|male>
# NMZARR_STORE points at the nmzarr 0.3 store; VOXNORM at the VoxNorm checkout (default:
# next to this repository), or NM_PYTHON at its env/.venv Python. Markers whose map is missing on
# either side (NODDI on a single-shell series) are left out of both.
set -euo pipefail
if [[ -n ${NM_PIPELINE:-} && -z ${VOXNORM:-} ]]; then
  echo "Error: NM_PIPELINE was renamed to VOXNORM; update your environment." >&2
  exit 1
fi
run=$1 nm=$2 dwi=$3 age=$4 sex=$5
here=$(cd "$(dirname "$0")" && pwd)
# VoxNorm checkout (VOXNORM, else next to this repository) and its Python environment.
python=${NM_PYTHON:-${VOXNORM:-${here}/../../../../../VoxNorm}/env/.venv/bin/python}
[[ -x ${python} ]] || {
  echo "Error: no VoxNorm Python at ${python} (set VOXNORM or NM_PYTHON; nm_pipeline was renamed to VoxNorm)" >&2
  exit 1
}
cli=(node "${here}/../../bin/voxnormweb.js" --store "${NMZARR_STORE:?set NMZARR_STORE}" --age "${age}" --sex "${sex}")
u=${nm}/anat/maps_ukb_space
declare -A ref_stub=([FA]=dti_FA [MD]=dti_MD [ICVF]=noddi_ICVF [ISOVF]=noddi_ISOVF [OD]=noddi_OD)
ours=() ref=()
for m in FA MD ICVF ISOVF OD; do
  if [[ -f "${run}/maps_UKB_${m}.nii.gz" && -f "${u}/maps_UKB_${ref_stub[${m}]}.nii.gz" ]]; then
    ours+=("${run}/maps_UKB_${m}.nii.gz")
    ref+=("${u}/maps_UKB_${ref_stub[${m}]}.nii.gz")
  fi
done
(( ${#ours[@]} )) || { echo "score.sh: no marker map on both sides" >&2; exit 1; }
rm -rf "${run}/z_ours" "${run}/z_ref"
"${cli[@]}" --prob-csf "${run}/maps_UKB_probCSF.nii.gz" --prob-wm "${run}/maps_UKB_probWM.nii.gz" -o "${run}/z_ours" "${ours[@]}" >/dev/null
"${cli[@]}" --prob-csf "${u}/maps_UKB_probCSF.nii.gz" --prob-wm "${u}/maps_UKB_probWM.nii.gz" -o "${run}/z_ref" "${ref[@]}" >/dev/null
"${python}" -I "${here}/compare.py" "${run}" "${nm}" "${dwi}" "${run}/z_ours" "${run}/z_ref"
