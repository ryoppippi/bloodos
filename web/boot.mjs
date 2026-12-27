export function serviceMask(allow) {
  const services = ['Input', 'Output', 'Clock', 'Schedule']
  if (!Array.isArray(allow)) throw new Error('Expected a list of services')
  let mask = 0
  for (const name of allow) {
    const bit = services.indexOf(name)
    if (bit < 0 || mask & (1 << bit)) throw new Error('Expected each of Input, Output, Clock or Schedule at most once')
    mask |= 1 << bit
  }
  return mask
}

// The same flat boot record goes to QEMU's raw loader and the Wasm board.
export function bootRecord({ program = new Uint8Array(), input = new Uint8Array(),
  files = new Uint8Array(), batch = false, save = false, live = false, allow, requireApp = false } = {}) {
  if (program.length > 131072) throw new Error('Application exceeds 128 KiB')
  if (input.length > 4096) throw new Error('Standard input exceeds 4096 bytes')
  if (files.length > 8192) throw new Error('Snapshot exceeds 8192 bytes')
  const record = new Uint8Array(16384 + program.length)
  const header = new DataView(record.buffer)
  header.setUint32(0, 0x31534f42, true)
  header.setUint32(4, (batch ? 1 : 0) | (save ? 2 : 0) | (live ? 4 : 0) |
    (allow === undefined ? 0 : 8) | (requireApp ? 16 : 0), true)
  header.setUint32(8, program.length, true)
  header.setUint32(12, input.length, true)
  header.setUint32(16, files.length, true)
  if (allow !== undefined) header.setUint32(20, serviceMask(allow), true)
  record.set(input, 32)
  record.set(files, 8192)
  record.set(program, 16384)
  return record
}

export function serialReader(write, onFrame) {
  let frame = null
  return {
    push(byte) {
      if (frame === null) {
        if (byte === 30) frame = ''
        else write(byte)
        return
      }
      if (byte !== 31) {
        const limit = frame[0] === 'S' ? 8192 + 4 : 8192
        if (frame.length >= 1 + 2 * limit || byte < 32 || byte > 126) throw new Error('Malformed UART frame')
        frame += String.fromCharCode(byte)
        return
      }
      if (!/^[RFS](?:[0-9a-f]{2})+$/.test(frame)) throw new Error('Malformed UART frame')
      const payload = new Uint8Array((frame.length - 1) / 2)
      for (let i = 0; i < payload.length; i++) {
        payload[i] = parseInt(frame.slice(1 + i * 2, 3 + i * 2), 16)
      }
      onFrame(frame[0], payload)
      frame = null
    },
    end() {
      if (frame !== null) throw new Error('Incomplete UART frame')
    },
  }
}

export function demoCommands() {
  return 'app\recho Blood on ARM64 | upper\rfault\rmem'
}
