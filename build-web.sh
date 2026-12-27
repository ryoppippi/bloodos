#!/bin/sh
set -eu
./build.sh
./machine/build.sh
node web/pack.mjs
