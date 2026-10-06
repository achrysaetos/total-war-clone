#!/bin/sh
# usage: art/log.sh phase decision why evidence result
printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" "$3" "$4" "$5" >> "$(dirname "$0")/../.audit/art.tsv"
