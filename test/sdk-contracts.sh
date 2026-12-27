#!/bin/sh
set -eu
project=$(mktemp -d)
trap 'rm -rf "$project"' EXIT
mkdir "$project/src"
cp sdk/package.blood "$project/"
cp sdk/api.blood "$project/src/"
cd "$project"

check_effect() {
    printf 'namespace kernel.app\npub fn app() -> u8 needs { %s } { %s; 0 }\n' "$1" "$2" >src/main.blood
    if blood check > result.log 2>&1 || ! grep -q 'rejected service_wiring' result.log; then
        cat result.log >&2
        echo "Expected a missing service for $2" >&2
        exit 1
    fi
    echo "Rejected $2 with $1 alone"
}

check_effect Output 'let _ = read_byte()'
check_effect Input 'let _ = print("no")'
check_effect Output 'let _ = uptime_ms()'
check_effect Clock 'yield_now()'

cat >src/main.blood <<'EOF'
namespace kernel.app
pub fn app() -> u8 needs { Input } { let _ = read_byte(); 0 }
EOF
sed 's/"app_read"/"user_call"/' src/api.blood >api.blood
mv api.blood src/
if blood build kernel.app.start --target linux-arm64 --emit ir -o app-ir > result.log 2>&1 ||
    ! grep -q 'ffi.symbols does not admit C symbol user_call' result.log; then
    cat result.log >&2
    echo 'Accepted an unlisted FFI symbol' >&2
    exit 1
fi
echo 'Rejected unlisted FFI symbol'
