#!/bin/sh
set -eu
./build.sh
./machine/build.sh
./build-apps.sh
node web/pack.mjs
