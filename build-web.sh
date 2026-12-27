#!/bin/sh
set -eu
./build.sh
nu --no-config-file machine/build.nu
./build-apps.sh
node web/pack.mjs
