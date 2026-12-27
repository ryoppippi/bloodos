#!/bin/sh
set -eu

project=$(mktemp -d)
trap 'rm -rf "$project"' EXIT
cp -R src package.blood package.lock blood-lint.json "$project/"
cd "$project"
chmod u+w src
blood check

reject() {
    if blood check > check.log 2>&1; then
        echo "Compiler accepted the invalid $1 example" >&2
        exit 1
    fi
    if ! awk -v error="rejected $1:" 'index($0, error) { found = 1 } END { exit !found }' check.log; then
        cat check.log >&2
        exit 1
    fi
    echo "Rejected $1 as expected"
}

cat > src/rejected.blood <<'BLOOD'
namespace kernel

priv fn unmarked_io() {
    put(65)
}
BLOOD
reject service_wiring

cat > src/rejected.blood <<'BLOOD'
namespace kernel

priv fn free_twice(mut frames: Frames, move space: Space) {
    release(mut frames, move space)
    release(mut frames, move space)
}
BLOOD
reject use_after_move

cat > src/rejected.blood <<'BLOOD'
namespace kernel

priv fn change_cpu() needs { Clock } {
    Cpu.stop_timer()
}
BLOOD
reject service_wiring
