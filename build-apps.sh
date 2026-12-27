#!/bin/sh
set -eu
mkdir -p build
for name in hello upper; do
    sh sdk/build.sh "examples/$name.blood" "build/$name.elf"
done
