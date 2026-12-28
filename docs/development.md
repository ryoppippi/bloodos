# Building and testing

It needs an Apple silicon Mac, or ARM64 or x86-64 Linux, with Nix flakes enabled.

```sh
nix build
nix flake check
nix run .#test-browser
nix run .#test-lab
nix build .#proof --no-link     # build only the supplementary Lean checks
```

The browser checks use fresh headless profiles. The default is Google Chrome in Applications on macOS and Chromium on Linux. Set `CHROME` to override the executable. Run both browser scenarios in a second engine with `nix run .#test-webkit` on macOS or `nix run .#test-firefox` on Linux. The [release checks](release.md) describe the hosts and limits of these tests.

`nix build` puts the launcher, ELF images, Wasm modules, HTML, ZIP and checksums in `result/`. Run `result/bin/bloodos demo` from any directory. The [flake modules](../nix) provide separate `image`, `host`, `machine`, `frontend`, `samples`, `sdk`, `web`, `release`, `verify`, `witness`, `proof` and `blood` outputs.

## Develop with Blood

Use `nix develop` or the supplied direnv configuration. The shell seeds a per-user cache of the pinned Blood test dependency so a fresh `blood run -- demo` works offline after Nix finishes. An explicit `BLOOD_PKG_CACHE` takes precedence.

From the repository root, `blood run` builds the guest and opens its shell. The [host program](../tools/main.blood) also accepts commands after `--`. [Just](../justfile) passes its recipes directly to Blood.

```sh
blood run -- twins
blood run -- demo
blood run -- witness
blood run -- build
blood run -- run --wasm examples/hello.blood
blood run -- verify
blood run -- test
just --list
```

`build` regenerates the full offline page in `build/bloodos.html`. `web` prints its path. `test` runs the board, CLI, local server and model tests. Run `blood run -- test-browser` for the offline page and `blood run -- test-lab` for local compilation. Use `blood run -- test-webkit` on macOS or `blood run -- test-firefox` on Linux for both scenarios. `just check` runs `nix flake check`. The [guest](../guest/src) has its own package so hosted process and filesystem services never enter the kernel package.

The browser uses JavaScript for Web APIs, DOM updates and the worker. Node handles host I/O, the Wasm runtime and the optional local servers. The build, tests and demo need no Rust toolchain. The [historical comparison](../comparison/README.md) obtains one separately. See [kernel design](design.md) and [the browser CPU](../machine/README.md).

## Publish the page

`just deploy` builds the page and uploads it to [bloodos.ryoppippi.com](https://bloodos.ryoppippi.com/) from your machine. It needs a Cloudflare login with `bunx cf auth login` and access to that domain. A fork changes `accountId`, `name` and `domains` in [cloudflare.config.ts](../cloudflare.config.ts) first. CI does not deploy.
