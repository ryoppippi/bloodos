#!/bin/sh
set -eu

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export BLOOD_NO_VERDICT_CACHE=1

for engine in vm native; do
    report=$work/$engine.json
    if ! blood test --engine "$engine" --tag verify --json >"$report" ||
        ! jq -e --arg engine "$engine" '
            .ok and .picked == 11 and .executed == .picked and .passed == .picked and
            .skipped == 0 and .refused == 0 and .cached == 0 and
            ([.choices[].name] | unique | length) == .picked and
            all(.choices[].observation; .engine == $engine and .stop == "Complete" and
                .ran == 1 and .budget_reached == false)
        ' "$report" >/dev/null; then
        cat "$report" >&2
        echo "Incomplete Blood model check on $engine" >&2
        exit 1
    fi
    jq -r '.choices[].name | ltrimstr("kernel.")' "$report" | sort >"$work/$engine.names"
    if [ "$engine" = vm ]; then cat "$work/$engine.names"; fi
    jq -r '"\(.requested_engine) passed \(.passed) model checks"' "$report"
done
diff -u "$work/vm.names" "$work/native.names"

sh test/contracts.sh
sh test/sdk-contracts.sh
