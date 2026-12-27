def main [] {
    ^$nu.current-exe --no-config-file build.nu
    ^$nu.current-exe --no-config-file machine/build.nu
    ^$nu.current-exe --no-config-file build-apps.nu
    ^node web/pack.mjs
}
