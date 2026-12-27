# BFS1 file snapshots

Save and restore explicitly. Type `halt` or press Ctrl-D at an empty prompt
to shut down cleanly. Choose a new path for each save.

```sh
printf 'write memo remember this\rhalt\r' | nix run . -- shell --save first.bfs
printf 'cat memo\rhalt\r' | nix run . -- shell --restore first.bfs
```

The guest validates every record before starting the shell. The host writes
a new private file only after a complete snapshot frame and a clean shutdown.
An ordinary boot starts with empty RAM. A snapshot contains file data in
plain text or binary, including any private input you chose to save. It
excludes executable images, processes and the console history.

A [nested board](design.md#forking-a-running-os) has a separate RAM directory. **Save RAM** always exports the outer directory, even when the foreground prompt belongs to a nested board. Suspended CPUs and their files disappear when the outer OS shuts down.

## From the browser to QEMU and back

In the browser, type `write note browser` and choose **Save RAM**. In a
terminal in the source checkout, use the downloaded file as the input.

```sh
printf 'cat note\recho qemu >> note\rhalt\r' | nix run . -- shell \
  --restore "$HOME/Downloads/bloodos.bfs" --save qemu.bfs
```

Open **Lab** and choose **Restore a snapshot…**. Select `qemu.bfs`, press
**Boot & run** and type `cat note`. You should see `browserqemu`. The
`write` command stores the literal text and `echo` adds a final newline.

## File format

A snapshot contains the occupied RAM files in slot order. Empty files keep their
names. Vacant slots take no space, so restored slot numbers can change.

| Field | Encoding |
| --- | --- |
| Magic | Four ASCII bytes `BFS1` |
| File count | One byte, 0 to 8 |
| Records | Exactly one record per occupied file |
| Checksum | Four bytes, little-endian FNV-1a over everything before this field |

Each record starts with a one-byte name length and a two-byte little-endian
content length. The name follows immediately, then the raw content. There are
no terminators or padding. Names are unique, case-sensitive and 1 to 16 bytes
long. They may contain ASCII letters, digits, hyphens, underscores and dots.
The names `.` and `..` are reserved. Content may contain any byte and occupies
0 to 512 bytes.

Start the checksum at `0x811c9dc5`. For each byte in order, XOR it into the
accumulator, multiply by `0x01000193` and keep the low 32 bits. This detects
accidental corruption and provides no authentication.

For example, a single file named `a` containing the bytes `00 ff` encodes as

```text
42 46 53 31 01 01 02 00 61 00 ff 51 8e bd 13
```

## Kernel interface

`encode_files` writes into a caller-supplied buffer and returns the number of
bytes used. It returns zero without writing if the buffer is too small. An
empty snapshot uses 9 bytes. Eight files with maximum-length names and content
use 4,257 bytes. The archive limit is 8,192 bytes including the checksum.

Pass only the used prefix to `decode_files`. It builds a fresh table and returns
`.None` for any malformed input, including duplicate names, truncation and
trailing bytes. Replace the live table only after receiving `.Some(files)`.
The codec uses fixed storage and performs no I/O.
