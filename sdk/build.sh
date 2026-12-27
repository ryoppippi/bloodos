#!/bin/sh
set -eu
unset CDPATH
if [ "$#" -ne 2 ]; then
    echo "Usage: $0 <source.blood> <output.elf>" >&2
    exit 2
fi
case $1 in /*) source_file=$1 ;; *) source_file=$PWD/$1 ;; esac
case $2 in /*) output=$2 ;; *) output=$PWD/$2 ;; esac
if [ ! -f "$source_file" ] || [ -d "$output" ] || [ "$source_file" -ef "$output" ]; then
    echo "Expected a regular source file and a distinct output path" >&2
    exit 2
fi
sdk=$(cd "$(dirname "$0")" && pwd -P)
project=$(mktemp -d "${TMPDIR:-/tmp}/bloodos.XXXXXXXX")
project=$(cd "$project" && pwd -P)
trap 'rm -rf "$project"' EXIT
mkdir "$project/app"
cd "$project/app"
mkdir src build
cp "$sdk/package.blood" .
cp "$sdk/api.blood" "$sdk/../src/abi.blood" src/
printf 'namespace kernel.app\n\n' >src/main.blood
cat "$source_file" >>src/main.blood
env -i PATH="$PATH" HOME="$project" TMPDIR="$project" BLOOD_DB="$project/db" BLOOD_OFFLINE=1 sh "$sdk/link.sh"
cp build/app.elf "$output"
