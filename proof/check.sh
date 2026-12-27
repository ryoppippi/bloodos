#!/bin/sh
set -eu
project=$(mktemp -d)
trap 'rm -rf "$project"' EXIT
cp -R src package.blood package.lock proof "$project/"
cd "$project"
chmod u+w src proof
export LEAN_PATH="$PWD"
for name in Frames Loader Pipes; do
    cp "proof/$name.lean" "$name.lean"
    lean -DwarningAsError=true -o "$name.olean" "$name.lean" >"$name.log" || {
        cat "$name.log" >&2
        exit 1
    }
    awk '
        /depends on axioms:/ {
            sub(/^.*depends on axioms: /, "")
            gsub(/propext|Classical[.]choice|Quot[.]sound|[][ ,]/, "")
            if (length) exit 1
            checked++
            next
        }
        /does not depend on any axioms/ { checked++; next }
        { exit 1 }
        END { if (!checked) exit 1 }
    ' "$name.log" || { cat "$name.log" >&2; exit 1; }
    echo "$name verified ($(wc -l <"$name.log") axiom reports)"
done
tests=src/lean_tests.blood
cp proof/checks.blood "$tests"
chmod u+w "$tests"
lean -DwarningAsError=true --run proof/Conformance.lean >>"$tests" || {
    tail -30 "$tests" >&2
    exit 1
}
blood test --engine vm -k 'Lean '
blood test --engine native -k 'Lean '
