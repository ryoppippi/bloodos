# BloodOS

**Fork an operating system before it finishes typing.**

```sh
nix run . -- twins
```

BloodOS boots another copy of itself, types `write world ` and stops before pressing Enter. The outer kernel forks the running machine. One copy finishes the line with `RED` and the other with `BLUE`. Both shells are yours.

![The nested BloodOS prompt splits in two. PID 3 reads RED, PID 4 reads BLUE and both still share seven of nine RAM blocks.](docs/twins.png)

On a fresh boot, type `nest 3` and then `cat world`. Press **Ctrl+Z** to return to the outer shell. Type `nest 4` and `cat world` to read the other file. Now try `fault` or `halt` inside one copy. The other keeps its files. The `|` prefix marks an inner console.

BloodOS is a small ARM64 operating system written in [Blood](https://github.com/anomalyco/blood). The same outer kernel ELF boots in QEMU and on a [Blood CPU](machine/) compiled to Wasm. Inside the guest, the kernel schedules an ARM64 build of that CPU as a user process. It can suspend the CPU, duplicate its registers and share its RAM until either process writes. [How the fork works](docs/design.md#forking-a-running-os)

## Boot it

From a checkout on an Apple silicon Mac or on ARM64 or x86-64 Linux, choose a command. Enable Nix flakes first. The first build downloads the pinned toolchain.

| Command | Result |
| --- | --- |
| `nix run . -- twins` | Fork a running BloodOS inside QEMU |
| `nix run . -- twins --wasm` | Try the same fork on the Wasm board in this terminal |
| `nix run .` | Start a fresh QEMU shell in this terminal |
| `nix run . -- shell --wasm` | Use the WebAssembly CPU in this terminal |
| `nix run .#web` | Open the self-contained HTML console in the default browser |
| `nix run . -- lab` | Print a local URL for editing and compiling Blood apps |
| `nix run . -- witness` | Replay a file model counterexample on both machines |
| `nix run .#verify` | Check thirteen finite models and eight compiler rejections with Blood |
| `nix build .#release` | Build `result/bloodos.html`, `result/bloodos.zip` and `result/SHA256SUMS` |

**No Nix on the target machine?** Copy the HTML file and open it directly. It includes the CPU, kernel, five apps and their sources. No server or network connection is required. The [portable ZIP](QUICKSTART.md) also runs prebuilt apps in a terminal with Node.js 24. To locate just the page use `nix run .#web -- --path`.

## Try the fork by hand

Start a fresh shell with `nix run .`, `nix run . -- shell --wasm` or **Reboot**. In the browser, **Twins** sends the same `twins` command as the launcher. Opening `bloodos.html#twins` runs it once on first boot. To choose your own words, follow these steps instead.

1. Type `write flag OUTER`, then `nest`. Wait for the second boot and the `| blood>` prompt.
2. Type `write flag ` including the trailing space. Leave the line unfinished and press **Ctrl+Z** or tap **^Z**.
3. Type `fork 3` and `ps`. Both boards share all nine 2 MiB blocks.
4. Type `nest 3`. Finish the waiting line with `RED` and press Enter. Read it with `cat flag`. Detach again.
5. Type `nest 4`. Finish the same waiting line with `BLUE`. Read it and detach.
6. Run `ps`, then `cat flag`. The boards now share seven blocks. The outer file still says `OUTER`.
7. Run `kill 3`, then `nest 4` and `cat flag`. Blue survives. Type `halt` to return to the outer shell, then `mem` to see the 50 free pages again.

Use the PIDs printed by the shell if you have already run other commands. Ctrl+Z freezes a board, and `bg PID` lets it run while you use the outer shell. You can have two inner boards at one level. **Save RAM** exports the outer directory only, but you can [copy files out](#pipe-a-file-out-of-another-os) first. Rebooting loses both inner machines.

For a shorter tour, run `nix run . -- demo`. An ARM64 app draws the Mandelbrot set, two processes exchange text through a pipe and the kernel stops a process that tries to read privileged memory. The launcher compares every serial byte from QEMU and Wasm through shutdown. **Demo** in the browser runs the commands and leaves the shell open.

![An ARM64 Mandelbrot application followed by a pipeline and a denied kernel read](docs/demo.png)

### Fork a machine while it is working

The board does not have to be idle. Start a prime search inside it, detach and give it time in the background.

1. On a fresh boot type `nest`, then `run` at the `| blood>` prompt. Press **Ctrl+Z**.
2. Type `bg 3`. Run `ps` twice. The slice count for the board keeps growing while you type.
3. Type `fork 3`. The copy is live too, and its prime search carries on from the same number.
4. Type `nest 3`, then `kill 3` to stop the search in this copy only. Detach, type `nest 4` and run `ps`. The other search is still going.

Anything a background board prints waits in the outer kernel until you return with `nest`. The kernel keeps the newest 1,024 bytes per board and says so if it had to drop earlier lines.

### Pipe a file out of another OS

Files inside a board belong to that board. The outer shell can still read them. Put the PID and a colon in front of the name.

```text
cat 3:world
cat 4:world | upper > note
wc -c < 3:world
```

The outer kernel asks the inner shell for its directory over the serial console, checks the reply and feeds the file to the pipe. An unfinished command at the inner prompt stays where it was. Reading wakes a frozen board, as `bg` does. You can only read, so a pipe never writes into another OS. Copy a file out this way and **Save RAM** will keep it.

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

## Boot your own kernel

The layer under BloodOS is in [metal/](metal/README.md). In `nix develop`, `blood run -- metal <package-dir> -o kernel.elf` turns a Blood package into a kernel for QEMU `virt`. Start from the [hello kernel](metal/hello/src/kernel.blood).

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
blood run -- twins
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
