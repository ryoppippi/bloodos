# BloodOS

Open `build/bloodos.html` in a browser and press **Demo**. The kernel, ARM64 CPU and four applications are in that file. You can copy it on its own and use it offline.

The guest computes an ASCII Mandelbrot set, connects two processes with a pipe and stops one process for attempting to read kernel memory. Then you have a live shell. Try the following commands.

```text
echo some words | upper > note
cat note
cat note | wc -w
ipc 42
run
ps
help
```

Open **Lab**, choose `upper.blood`, clear **Input** under **Allowed services** and press **Boot & run**. The app stops with `Input denied.` The shell still has your file if you chose **Keep current files**. Switch Input back on to run the filter. The lab runs the supplied programs and imported BloodOS ELF files offline. Save RAM files before leaving the page.

Open **Proof** to replay a bug the file model caught during the build. A failed append leaves the original file at 1 B. The deliberately changed kernel loses that byte. Uncheck **Start with x** to try an exact fit. The replay uses two separate guests and leaves your shell alone.

## Terminal

Run these from the extracted directory with Node.js 24. No npm install is needed. If Blood 0.0.24 is also on PATH you can replace `node cli/main.mjs` with `blood run --` in these examples. Run `blood run -- web` to print the path to the bundled page.

```sh
node cli/main.mjs shell --wasm build/mandelbrot.elf
printf 'hello\n' | node cli/main.mjs run --wasm --allow Input,Output build/upper.elf
```

Type `app` in the shell to run the attached program. Type `halt` or press Ctrl+D at an empty prompt to power off.

On macOS or Linux with `qemu-system-aarch64` on PATH, leave out `--wasm` to use QEMU. Run `node cli/main.mjs demo` to compare both machines byte for byte. Run `node cli/main.mjs witness` to compare the normal kernel and `build/append-bug.elf` on both boards. Only the replay uses the changed kernel. A clean shutdown is required to save files.

```sh
printf 'write note hello\nhalt\n' | node cli/main.mjs shell --wasm --save first.bfs
printf 'cat note\nhalt\n' | node cli/main.mjs shell --restore first.bfs
```

## Build your own app

The archive includes example sources, the SDK and the launcher. Compilation requires the Blood 0.0.24 compiler, Clang 21 and ld.lld 21 on PATH. See [the SDK](sdk/README.md) or use `nix run . -- lab` from the [source checkout](https://github.com/x-ryoppippi/bloodos) for the pinned tools and local browser compiler.

Use trusted sources and binaries. This is an experimental OS. Snapshots contain the file data in clear and omit processes and console history. BloodOS uses the [MIT licence](LICENSE). See [third-party notices](web/THIRD_PARTY_NOTICES.txt) for the bundled components.
