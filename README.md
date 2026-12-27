# BloodOS

A small ARM64 operating system written in [Blood](https://github.com/anomalyco/blood). Boot the **same kernel ELF** in QEMU or in a browser. Two import-free Wasm modules compiled from Blood provide the [AArch64 board](machine/) and [console](frontend/src). The shell, scheduler, page tables, pipes and applications all run inside the guest.

```sh
nix run . -- demo
```

This runs an ARM64 Mandelbrot program, pipes text between processes, faults a disposable process and checks the free page count. It boots both machines and compares every serial byte through shutdown. The browser's **Demo** button runs the same commands and leaves the shell open.

![BloodOS drawing the Mandelbrot set, running a pipeline and surviving a denied kernel read](docs/demo.png)

## Boot it

From a checkout on an Apple silicon Mac or on ARM64 or x86-64 Linux, choose a command. Enable Nix flakes first. The first build downloads the pinned toolchain.

| Command | Result |
| --- | --- |
| `nix run .` | Start a fresh QEMU shell in this terminal |
| `nix run . -- shell --wasm` | Use the WebAssembly CPU in this terminal |
| `nix run .#web` | Open the self-contained HTML console in the default browser |
| `nix run . -- lab` | Print a local URL for editing and compiling Blood apps |
| `nix run . -- witness` | Replay a file model counterexample on both machines |
| `nix run .#verify` | Check twelve finite models and eight compiler rejections with Blood |
| `nix build .#release` | Build `result/bloodos.html`, `result/bloodos.zip` and `result/SHA256SUMS` |

**No Nix on the target machine?** Copy the HTML file and open it directly. It includes the CPU, kernel, five apps and their sources. No server or network connection is required. The [portable ZIP](QUICKSTART.md) also runs prebuilt apps in a terminal with Node.js 24. To locate just the page use `nix run .#web -- --path`.

## Can a failed write delete a file?

Press **Proof** in the browser, or run these commands.

```sh
nix run . -- witness
nix run . -- witness empty
```

Two copies of the kernel try to append 512 bytes to a file containing `x`. Both report the 512-byte limit. Now look at `ls`. The original kept one byte. A [one-line change](tools/witness.blood) in the second kernel silently left zero. Uncheck **Start with x** to see the exact-fit case. Both guests save all 512 bytes.

The change passes the type checker. During the build, Blood's [file model](docs/verification.md#a-failure-the-model-catches) catches it on both the VM and native engines. The browser replays the failure on two fresh guests without touching your shell. The CLI also checks every serial byte against QEMU.

## Try the shell

```text
run
ps
echo a small OS | upper > note
cat note
cat note | wc -w
ipc 42
fault
mem
kill 3
mem
halt
```

In a fresh guest, PID 1 is the shell, PID 2 echoes messages and PID 3 is your prime search. Run `ps` twice to see its progress. The `fault` command starts a child that tries to read kernel memory. The MMU denies the read and the kernel reclaims the child's pages. Your prime search keeps running. Stopping it returns seven more pages, leaving 50 of 64 free.

Use `help` for the command list. Up and Down recall the last eight commands and return to your unfinished line. The guest forgets this history on reboot. Ctrl+U erases the line, Ctrl+C cancels it and Ctrl+D at an empty prompt powers off. The shell accepts 96 printable ASCII bytes per line. Up to four processes can exchange bytes through bounded pipes. Use `<` to read a RAM file, `>` to replace it or `>>` to append. A failed pipeline leaves the destination intact.

### Take files with you

Each boot starts with empty RAM unless you restore a [snapshot](docs/snapshots.md). Eight files of up to 512 bytes fit in the directory. Save to a new path on a clean halt, or choose **Save RAM** in the browser. Load that same `.bfs` file in **Lab** or from the terminal.

```sh
printf 'write note saved from QEMU\nhalt\n' | nix run . -- shell --save first.bfs
printf 'cat note\nhalt\n' | nix run . -- shell --wasm --restore first.bfs
```

## Run a Blood program

```blood
pub fn app() -> u8 needs { Output } {
    if print("Hello, BloodOS!\n") { 0 } else { 1 }
}
```

```sh
nix run . -- run --allow Output examples/hello.blood
printf 'one ELF\n' | nix run . -- run --wasm examples/upper.blood
nix run . -- build examples/upper.blood -o upper.elf
nix run . -- shell upper.elf
```

In that last shell, type `echo hello | app | wc -c`. The answer is `6`, including the newline. The [SDK](sdk/README.md) links static ARM64 executables. Each run gets private code, data and stack pages.

The compiler checks `needs` through helper calls. Try adding `read_byte()` to the greeting with only `Output` declared. The local lab shows the compiler's `service_wiring` diagnostic. To see the runtime check, run [the uppercase filter](examples/upper.blood) with only `Output` allowed. The guest reports `Input denied.` even for a prebuilt ELF.

### Serve one request per boot

```sh
nix run . -- serve --port 8080 --allow Input,Output
```

In a second terminal, try `curl http://127.0.0.1:8080/health` or `curl --data 'hello' http://127.0.0.1:8080/upper`. A loopback bridge forwards a bounded request to [an HTTP app written in Blood](examples/http.blood) inside a fresh Wasm machine. The guest has no network device or outbound socket API. Stop the bridge with Ctrl+C.

## Why Blood?

Hardware dependencies are visible in function signatures. The app dispatcher can read a clock without acquiring the ability to stop the timer. Page allocation and scheduling decisions need no hardware services, so the same code can run under Blood's model checker. [The Rust comparison](comparison/README.md) rebuilds the same initial pre-emption experiment in both languages and explains where Rust's bare-metal support helped.

[Verification](docs/verification.md) describes each model, the properties it checks and the limits of the result. The models cover selected finite domains. BloodOS is an experimental, single-core system. It has its own ABI, no Linux compatibility, no shared host filesystem and no persistent disk. Use trusted programs and source code. Neither the compiler nor the launcher is a hardened sandbox for hostile input.

## Build and test

```sh
nix build
nix flake check
nix run .#test-browser
nix run .#test-lab
nix build .#proof --no-link     # build only the supplementary Lean checks
```

The browser checks use fresh headless profiles. The default is Google Chrome in Applications on macOS and Chromium on Linux. Set `CHROME` to override the executable. Run both browser scenarios in a second engine with `nix run .#test-webkit` on macOS or `nix run .#test-firefox` on Linux. The [release checks](docs/release.md) describe the hosts and limits of these tests.

`nix build` puts the launcher, ELF images, Wasm modules, HTML, ZIP and checksums in `result/`. Run `result/bin/bloodos demo` from any directory. The [flake modules](nix) provide separate `image`, `host`, `machine`, `frontend`, `samples`, `sdk`, `web`, `release`, `verify`, `witness`, `proof` and `blood` outputs.

### Develop with Blood

Use `nix develop` or the supplied direnv configuration. The shell seeds a per-user cache of the pinned Blood test dependency so a fresh `blood run -- demo` works offline after Nix finishes. An explicit `BLOOD_PKG_CACHE` takes precedence.

From the repository root, `blood run` builds the guest and opens its shell. The [host program](tools/main.blood) also accepts commands after `--`. [Just](justfile) passes its recipes directly to Blood.

```sh
blood run -- demo
blood run -- witness
blood run -- build
blood run -- run --wasm examples/hello.blood
blood run -- verify
blood run -- test
just --list
```

`build` regenerates the full offline page in `build/bloodos.html`. `web` prints its path. `test` runs the board, CLI, local server and model tests. Run `blood run -- test-browser` for the offline page and `blood run -- test-lab` for local compilation. Use `blood run -- test-webkit` on macOS or `blood run -- test-firefox` on Linux for both scenarios. `just check` runs `nix flake check`. The [guest](guest/src) has its own package so hosted process and filesystem services never enter the kernel package.

The browser uses JavaScript for Web APIs, DOM updates and the worker. Node handles host I/O, the Wasm runtime and the optional local servers. The build, tests and demo need no Rust toolchain. The [historical comparison](comparison/README.md) obtains one separately. See [kernel design](docs/design.md) and [the browser CPU](machine/README.md).

## Licence

BloodOS is available under the [MIT licence](LICENSE). The bundled components have their own [notices](web/THIRD_PARTY_NOTICES.txt).
