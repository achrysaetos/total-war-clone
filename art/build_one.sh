#!/bin/sh
# Build one model and its contact sheet; log to art/out/logs/<id>.log.
ART=$(cd "$(dirname "$0")" && pwd)
id=$1
log="$ART/out/logs/$id.log"
if blender -b --python-exit-code 1 --python "$ART/build.py" -- "$id" > "$log" 2>&1 &&
   blender -b --python-exit-code 1 --python "$ART/sheet.py" -- "$id" >> "$log" 2>&1; then
  grep "built in" "$log"
else
  echo "FAILED $id (see $log)"; exit 1
fi
