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

node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
const html = readFileSync('build/bloodos.html', 'utf8')
for (const file of ['LICENSE', 'web/THIRD_PARTY_NOTICES.txt']) {
  const text = readFileSync(file, 'utf8')
  assert.ok(text.includes('MIT License') && html.includes(text), 'Missing notice from ' + file)
}
const images = {
  'kernel.elf': html.match(/var KERNEL_IMAGE = '([^']+)'/)[1],
  'machine.wasm': html.match(/var MACHINE_IMAGE = '([^']+)'/)[1],
}
const examples = JSON.parse(html.match(/var EXAMPLES = (.+);/)[1])
for (const [name, app] of Object.entries(examples)) images[name + '.elf'] = app.elf
assert.deepEqual(Object.keys(images).sort(), readdirSync('build').filter(name => /\.(elf|wasm)$/.test(name)).sort())
for (const [name, encoded] of Object.entries(images)) {
  const file = readFileSync('build/' + name)
  assert.ok(file.length && file.equals(Buffer.from(atob(encoded), 'latin1')), name + ' differs between the page and the archive')
}
JS

node cli/main.mjs demo >"$work/demo.log"
printf 'blood on arm64\n' | node cli/main.mjs run --wasm --allow Input,Output build/upper.elf >"$work/output"
printf 'BLOOD ON ARM64\n' | cmp - "$work/output"
printf 'write memo portable\nhalt\n' | node cli/main.mjs shell --wasm --save first.bfs >"$work/save.log"
printf 'app <memo\nhalt\n' | node cli/main.mjs shell --restore first.bfs build/upper.elf >"$work/restore.log"
grep -qx PORTABLE "$work/restore.log"
