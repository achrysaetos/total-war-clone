#!/bin/sh
# Rebuild unit models into public/assets/models, render contact sheets, validate.
# usage: art/build.sh [-j N] [id ...]      (no ids = every model)
set -eu
ART=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$ART")
JOBS=3
if [ "${1:-}" = "-j" ]; then JOBS=$2; shift 2; fi
IDS=${*:-"rome_hastati rome_triarii rome_velites rome_archer rome_eques rome_general gaul_swordsman gaul_spearman gaul_skirmisher gaul_slinger gaul_rider gaul_chieftain horse"}
mkdir -p "$ART/out/logs"
cd "$ROOT"
status=0
# Riders' contact sheets draw the horse from its exported files, so the horse goes first.
case " $IDS " in *" horse "*) "$ART/build_one.sh" horse || status=1; IDS=$(echo " $IDS " | sed 's/ horse / /');; esac
echo $IDS | tr ' ' '\n' | xargs -P "$JOBS" -n 1 "$ART/build_one.sh" || status=1
node "$ART/validate.mjs" ${*:-} || status=1
exit $status
