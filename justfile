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

# Format Nix sources and this recipe file
fmt:
    @fmt
