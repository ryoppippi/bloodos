# Checking a BloodOS build

Run from a clean checkout with Nix flakes enabled. Building these outputs writes local files. It does not change repository visibility, publish a release or start a persistent listener.

```sh
nix build
nix flake check
nix run .#verify
nix run . -- demo
printf 'nest 4\ncat world\nhalt\nkill 3\nmem\nhalt\n' | nix run . -- twins --wasm
nix run . -- witness
nix run . -- witness empty
nix run .#test-browser
nix run .#test-lab
nix build .#release
nix build .#release --rebuild --no-link
```

- `flake check` checks formatting, host tools, guest code, compiler rejections, finite models, Lean proofs, both Wasm modules, board equivalence, the CLI and the unpacked archive for the host system. The CLI tests include interrupting an active build or QEMU session and repeatedly reusing all eight files after a refused append.
- `verify` reruns the Blood models on both engines without using previous verdicts. See [what each proof covers](verification.md).
- `demo` compares the complete serial transcripts, including the final `PASS`. A successful run prints the guest transcript on stdout and the number of matching bytes on stderr.
- `twins` boots another BloodOS, forks a partial command and keeps both copies. The script above revisits `BLUE`, stops both boards and reports `50/64 pages free`. Remove `--wasm` for QEMU. The CLI checks compare the files and shared block counts. Scheduling counters can differ.
- `witness` reproduces the difference that Blood detected in the changed kernel. `witness empty` checks the exact-fit case. Both compare QEMU with the Wasm board. See [the file experiment](verification.md#a-failure-the-model-catches).
- The Chrome checks use fresh profiles. One blocks network access, opens the generated file and checks the live fork on desktop and touch layouts. The other tests the loopback bridge and lab, including an actual compiler rejection followed by a successful ARM64 build. It runs the downloaded ELF in QEMU and takes a [file from the browser to QEMU and back](snapshots.md#from-the-browser-to-qemu-and-back). On macOS the default browser binary is `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. Linux uses pinned Chromium and a font configuration for headless machines. Set `CHROME` to use another installation.
- For a second engine, run `nix run .#test-webkit` on an Apple silicon Mac or `nix run .#test-firefox` on Linux. Each command downloads its pinned browser on demand and runs both the offline and local lab scenarios. The narrow viewport uses touch input on all engines. Firefox uses its desktop viewport rules at the requested width. These checks do not cover physical phones.
- `--rebuild` asks Nix to repeat the packaging derivation and compare it with the stored output. For a wider reproducibility check rebuild `.#image` and `.#web` as well. `.#samples` links independently compiled example ELFs. Rebuilding just that collection rechecks its links.

For Linux evaluation from a Mac run `nix flake check --all-systems --no-build`. Evaluation only checks the expressions. Run the commands above on each target system to exercise the binaries. Use `nix build .#proof --no-link` to run the Lean checks separately.

## Host coverage

With Blood 0.0.24, the flake checks, Blood verification, serial demo, offline console and local lab ran on Apple silicon macOS and in disposable Linux containers on the same Mac. The Linux ARM64 tools ran natively in the Linux VM. The x86-64 tools ran under emulation with an ARM64 Nix process managing the builds. This leaves physical x86-64 hardware untested.

The three builds produced byte-identical HTML, ZIP and checksum files. To repeat the comparison, copy the three outputs from each build to separate directories and compare each pair with `cmp`. Changes to the toolchain or the inputs can change the bytes.

## Artefacts

| Path | Contents |
| --- | --- |
| `result/bloodos.html` | One offline page, including both guest images for the replay, emulated board, console, applications, example sources and third-party notices |
| `result/bloodos.zip` | The page, prebuilt ELFs, both Wasm modules, Blood tools, Node launcher, SDK, notices and [quick start](../QUICKSTART.md) |
| `result/SHA256SUMS` | Digests for the two files above |

The archive test decodes the kernel, the deliberately changed replay kernel, both Wasm modules and every application embedded in the HTML. Each binary must match its counterpart in the ZIP byte for byte. Both checksum lists could still pass if two different builds had been packaged together. The test also runs the extracted Blood tools offline, opens a forked OS on Wasm, checks the page path and recompiles the hello application for byte comparison with the shipped ELF.

The ZIP uses a sorted file list and fixed timestamps. The extracted directory has a second manifest for its contents. Verify both on macOS with the following commands. Use a new temporary directory for the extracted copy.

```sh
(cd result && shasum -a 256 -c SHA256SUMS)
work=$(mktemp -d)
unzip -q result/bloodos.zip -d "$work"
(cd "$work/bloodos" && shasum -a 256 -c SHA256SUMS && node cli/main.mjs demo)
```

The checksums let you detect accidental changes. They do not establish who produced a file. The archive omits build logs, terminal recordings, user snapshots, compiler binaries and host configuration.

## Before a public release

Review the full history for material that should remain private. Both the HTML and ZIP include the [MIT licence](../LICENSE) for BloodOS and [third-party notices](../web/THIRD_PARTY_NOTICES.txt) for the bundled components. Keep snapshots and transcripts private unless their contents have been reviewed.

Use a copy of the generated offline file for a static demo. The lab and HTTP bridge are local development tools. Neither belongs on a public network. See [host boundaries](design.md#host-boundaries).
