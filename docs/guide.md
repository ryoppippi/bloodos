# Using BloodOS

BloodOS runs in a terminal or in a browser. It is the same kernel file in all three rows.

| Where | Start it | What runs the kernel |
| --- | --- | --- |
| Terminal | `nix run .` | QEMU |
| Terminal | `nix run . -- shell --wasm` | The CPU written in Blood, in Node.js |
| Browser | `nix run .#web` | The CPU written in Blood, in the page |

The browser page is one file and works offline. It adds buttons, a processor panel, a file drop and touch controls. The terminal can save files on exit, compile apps and serve HTTP. The commands below work in both. Each section starts from a fresh boot.

![Two inner machines after a fork. One prints RED, the other BLUE.](images/twins.png)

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

![An ARM64 Mandelbrot application followed by a pipeline and a denied kernel read](images/demo.png)

### Fork a machine while it is working

The board does not have to be idle. Start a prime search inside it, detach and give it time in the background.

1. On a fresh boot type `nest`, then `run` at the `| blood>` prompt. Press **Ctrl+Z**.
2. Type `bg 3`. Run `ps` twice. The slice count for the board keeps growing while you type.
3. Type `fork 3`. The copy is live too, and its prime search carries on from the same number.
4. Type `nest 3`, then `kill 3` to stop the search in this copy only. Detach, type `nest 4` and run `ps`. The other search is still going.

![The process table lists two live boards. Their slice counts grow while the outer shell stays usable.](images/background.png)

Anything a background board prints waits in the outer kernel until you return with `nest`. The kernel keeps the newest 1,024 bytes per board and says so if it had to drop earlier lines.

### Pipe a file out of another OS

Files inside a board belong to that board. The outer shell can still read them. Put the PID and a colon in front of the name.

```text
cat 3:world
cat 4:world | upper > note
wc -c < 3:world
```

![The outer shell reads RED from PID 3 and saves the lower-case contents of PID 4. The half-typed command in PID 4 is still there.](images/pipe.png)

The outer kernel asks the inner shell for its directory over the serial console, checks the reply and feeds the file to the pipe. An unfinished command at the inner prompt stays where it was. Reading wakes a frozen board, as `bg` does. You can only read, so a pipe never writes into another OS. Copy a file out this way and **Save RAM** will keep it.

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

Each boot starts with empty RAM unless you restore a [snapshot](snapshots.md). Eight files of up to 512 bytes fit in the directory. Save to a new path on a clean halt, or choose **Save RAM** in the browser. Load that same `.bfs` file in **Lab** or from the terminal.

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

In that last shell, type `echo hello | app | wc -c`. The answer is `6`, including the newline. The [SDK](../sdk/README.md) links static ARM64 executables. Each run gets private code, data and stack pages.

The compiler checks `needs` through helper calls. Try adding `read_byte()` to the greeting with only `Output` declared. The local lab shows the compiler's `service_wiring` diagnostic. To see the runtime check, run [the uppercase filter](../examples/upper.blood) with only `Output` allowed. The guest reports `Input denied.` even for a prebuilt ELF.

### Serve one request per boot

```sh
nix run . -- serve --port 8080 --allow Input,Output
```

In a second terminal, try `curl http://127.0.0.1:8080/health` or `curl --data 'hello' http://127.0.0.1:8080/upper`. A loopback bridge forwards a bounded request to [an HTTP app written in Blood](../examples/http.blood) inside a fresh Wasm machine. The guest has no network device or outbound socket API. Stop the bridge with Ctrl+C.
