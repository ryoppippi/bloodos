def main [] {
    ^$nu.current-exe --no-config-file build.nu
    ^$nu.current-exe --no-config-file machine/build.nu
    ^$nu.current-exe --no-config-file build-apps.nu
    do {
        cd frontend
        $env.BLOOD_CPU = 'generic'
        ^blood build frontend.main --target wasm32-unknown-unknown --emit cdylib --release -o ../build/frontend.wasm
    }
    ^node web/pack.mjs
}
