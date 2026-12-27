export function createFrontend(module) {
  function instance() {
    const { exports: core } = new WebAssembly.Instance(module)
    core.__wasm_call_ctors()
    const allocate = bytes => {
      const address = core.blood_alloc(bytes, 16) >>> 0
      if (!address) throw new Error('Unable to allocate console memory')
      return address
    }
    return { core, allocate }
  }

  const { core, allocate } = instance()
  const record = allocate(16384 + 131072)
  const app = allocate(131072)
  const inputBytes = allocate(4096)
  const snapshot = allocate(8196)
  const names = allocate(64)
  const terminal = allocate(core.terminal_size())
  const incoming = allocate(16384)
  const row = allocate(512)
  const before = allocate(8192)
  const after = allocate(8192)
  const outgoing = allocate(8192)
  // Take views after allocation. Growing a Wasm memory detaches earlier views.
  const memory = new Uint8Array(core.memory.buffer)
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()

  function serviceMask(allow) {
    const error = 'Expected each of Input, Output, Clock or Schedule at most once'
    if (!Array.isArray(allow)) throw new Error('Expected a list of services')
    if (allow.length > 4) throw new Error(error)
    for (const name of allow) {
      if (typeof name !== 'string' || !name.length || name.length > 8 || name.includes(',')) throw new Error(error)
    }
    const bytes = encoder.encode(allow.join(','))
    if (bytes.length > 64) throw new Error(error)
    memory.set(bytes, names)
    const mask = core.service_mask(names, bytes.length)
    if (mask > 15) throw new Error(error)
    return mask
  }

  function bootRecord({ program = [], input = [], files = [],
    batch = false, save = false, live = false, allow, requireApp = false } = {}) {
    if (program.length > 131072) throw new Error('Application exceeds 128 KiB')
    if (input.length > 4096) throw new Error('Standard input exceeds 4096 bytes')
    if (files.length > 8192) throw new Error('Snapshot exceeds 8192 bytes')
    const flags = (batch ? 1 : 0) | (save ? 2 : 0) | (live ? 4 : 0) |
      (allow === undefined ? 0 : 8) | (requireApp ? 16 : 0)
    const mask = allow === undefined ? 0 : serviceMask(allow)
    memory.set(program, app)
    memory.set(input, inputBytes)
    memory.set(files, snapshot)
    const size = core.boot_record(record, 147456, app, program.length, inputBytes, input.length,
      snapshot, files.length, flags, mask)
    if (size < 16384) throw new Error('Invalid boot record')
    return memory.slice(record, record + size)
  }

  function serialReader(write, onFrame) {
    const { core: uart, allocate } = instance()
    const frame = allocate(uart.frame_size())
    const output = allocate(8196)
    uart.frame_reset(frame)
    return {
      push(byte) {
        const tag = uart.frame_byte(frame, byte)
        if (!tag) return
        if (tag === 1) return write(byte)
        if (tag === 2) throw new Error('Malformed UART frame')
        const length = uart.frame_copy(frame, output, 8196)
        if (!length) throw new Error('Empty UART frame')
        onFrame(String.fromCharCode(tag), new Uint8Array(uart.memory.buffer, output, length).slice())
      },
      end() {
        if (uart.frame_open(frame)) throw new Error('Incomplete UART frame')
      },
    }
  }

  function receive(bytes, commit) {
    for (let at = 0; at < bytes.length; at += 16384) {
      const chunk = bytes.slice(at, at + 16384)
      memory.set(chunk, incoming)
      let i = 0
      while (i < chunk.length) {
        const result = core.terminal_read(terminal, incoming + i, chunk.length - i, row, 512)
        const length = (result >>> 16) - 1
        i += result & 65535
        if (length >= 0) commit(decoder.decode(memory.subarray(row, row + length)))
      }
    }
    const n = core.terminal_copy(terminal, row, 512)
    return { text: decoder.decode(memory.subarray(row, row + n)), column: core.terminal_column(terminal) }
  }

  function edit(previous, text) {
    if (previous.length > 4096 || text.length > 4096) throw new Error('Input buffer full')
    for (const [ptr, value] of [[before, previous], [after, text]]) {
      const units = new Uint16Array(memory.buffer, ptr, value.length)
      for (let i = 0; i < value.length; i++) units[i] = value.charCodeAt(i)
    }
    const result = core.keyboard_edit(before, previous.length, after, text.length, outgoing, 8192)
    return { bytes: memory.slice(outgoing, outgoing + (result & 65535)), skipped: !!(result >>> 16) }
  }

  function snapshotRequest(id) {
    const n = (id >>> 0) === id ? core.snapshot_request(id, outgoing, 5) : 0
    if (!n) throw new Error('Reboot before exporting more files.')
    return memory.slice(outgoing, outgoing + n)
  }

  function snapshotId(bytes) {
    if (bytes.length > 8196) throw new Error('Unexpected serial frame.')
    memory.set(bytes, snapshot)
    const id = core.snapshot_id(snapshot, bytes.length) >>> 0
    if (!id) throw new Error('Unexpected serial frame.')
    return id
  }

  function witnessKeys(existing) {
    const n = core.witness_keys(Number(existing), outgoing, 160)
    if (!n) throw new Error('Expected an empty file or one initial byte')
    return memory.slice(outgoing, outgoing + n)
  }

  function witnessResult(normal, changed, existing) {
    if (normal.length > 8192 || changed.length > 8192) throw new Error('Unexpected replay output')
    memory.set(normal, before)
    memory.set(changed, after)
    const left = core.witness_size(before, normal.length)
    const right = core.witness_size(after, changed.length)
    const first = core.witness_compare(before, normal.length, after, changed.length, Number(existing))
    if (first === -2) {
      throw new Error('The kernels did not reproduce the checked file behaviour')
    }
    return { left, right, first }
  }

  return { serviceMask, bootRecord, serialReader, receive, edit, snapshotRequest, snapshotId,
    witnessKeys, witnessResult,
    reset: () => core.terminal_reset(terminal) }
}

export function demoCommands() {
  return 'app\recho Blood on ARM64 | upper\rfault\rmem'
}
