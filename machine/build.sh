#!/bin/sh
set -eu
mkdir -p build
rustc --edition=2021 --target wasm32-unknown-unknown --crate-type=cdylib -D warnings \
    -O -C strip=symbols machine/lib.rs -o build/machine.wasm
