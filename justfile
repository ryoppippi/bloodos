set shell := ["blood", "run", "--"]

[private]
default:
    @list

# Build the kernel, both Wasm modules, example apps and the offline console
build:
    @build

# Boot a fresh QEMU shell
run:
    @shell

# Build a Blood package as a kernel and boot it without an OS
[positional-arguments]
[script("sh")]
metal dir="metal/hello" *flags:
    exec blood run -- metal "$@"

# Copy the smallest kernel into a new directory
[script("sh")]
new dir:
    set -eu
    test ! -e {{ quote(dir) }} || { echo {{ quote(dir) }} already exists >&2; exit 1; }
    cp -R metal/hello {{ quote(dir) }}
    echo Edit {{ quote(dir) }}/src/kernel.blood, then run: just metal {{ quote(dir) }}

# Fork a running guest and explore both copies
twins:
    @twins

# Compare a scripted guest session on QEMU and Wasm
demo:
    @demo

# Replay a file model counterexample on both boards
witness:
    @witness

# Print the local path to the offline console
web:
    @web

# Start the local Blood compiler and console
lab:
    @lab

# Serve HTTP requests through an ARM64 app
serve:
    @serve

# Run the guest, host, CPU and console suites
test:
    @test

# Run the finite Blood models and compiler rejection checks
verify:
    @verify

# Check the supplementary Lean proofs and Blood conformance tests
proof:
    @proof

# Compare the original checkpoint and archived Rust CPU
compare:
    @compare

# Exercise the packaged console in Chrome
test-browser:
    @test-browser

# Exercise both loopback servers and the browser compiler
test-lab:
    @test-lab

# Check all local Nix outputs for this platform
check:
    @check

# Build the portable files and checksums
release:
    @release

# Publish the offline page to bloodos.ryoppippi.com
[script("sh")]
deploy:
    set -eu
    page=$(nix build .#release --no-link --print-out-paths)/bloodos.html
    mkdir -p build/site
    install -m 644 "$page" build/site/index.html
    install -m 644 web/og.jpg web/film.mp4 build/site/
    # Stop Cloudflare from adding its own scripts to the page.
    printf '/*\n  Cache-Control: public, max-age=0, must-revalidate, no-transform\n' > build/site/_headers
    exec bunx cf deploy build/site

# Format Nix sources and this recipe file
fmt:
    @fmt
