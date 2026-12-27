#!/bin/sh
set -eu
unset CDPATH

release=$(cd "$1" && pwd -P)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
(cd "$release" && sha256sum --check --strict SHA256SUMS)
cd "$work"
unzip -q "$release/bloodos.zip"
cd bloodos
sha256sum --check --strict SHA256SUMS
cmp "$release/bloodos.html" build/bloodos.html
if [ -n "$(find . -type l -print -quit)" ]; then
    echo 'Unexpected symbolic link in the portable archive' >&2
    exit 1
fi

node cli/main.mjs demo >"$work/demo.log"
printf 'blood on arm64\n' | node cli/main.mjs run --wasm --allow Input,Output build/upper.elf >"$work/output"
printf 'BLOOD ON ARM64\n' | cmp - "$work/output"
printf 'write memo portable\nhalt\n' | node cli/main.mjs shell --wasm --save first.bfs >"$work/save.log"
printf 'app <memo\nhalt\n' | node cli/main.mjs shell --restore first.bfs build/upper.elf >"$work/restore.log"
grep -qx PORTABLE "$work/restore.log"
