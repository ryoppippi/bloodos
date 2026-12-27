const ramSize = 32 << 20

export function createCpu(module, tx) {
  const { exports: core } = new WebAssembly.Instance(module)
  core.__wasm_call_ctors()
  const state = core.blood_alloc(core.state_size(), 16) >>> 0
  const start = core.blood_alloc(ramSize, 16) >>> 0
  if (!state || !start) throw new Error('Unable to allocate guest memory')
  const ram = new Uint8Array(core.memory.buffer, start, ramSize)
  return {
    ram,
    boot: entry => core.boot(state, entry),
    rx: byte => core.rx(state, byte),
    pc: () => core.pc(state),
    instruction: () => core.instruction(state),
    ticks: () => core.ticks(state),
    el: () => core.el(state),
    step(budget) {
      for (;;) {
        const result = core.step(state, start, ramSize, budget)
        if (result < 256) return result
        tx(result & 255)
        budget = (result >>> 8) - 1
      }
    },
  }
}

export function createMachine(wasm, elf, tx, record) {
  const header = new DataView(elf.buffer, elf.byteOffset, elf.byteLength)
  const u16 = i => header.getUint16(i, true)
  const u32 = i => header.getUint32(i, true)
  const u64 = i => {
    const value = Number(header.getBigUint64(i, true))
    if (!Number.isSafeInteger(value)) throw new Error('Unsafe ELF offset')
    return value
  }
  if (elf.length < 64 || u32(0) !== 0x464c457f || elf[4] !== 2 || elf[5] !== 1 ||
      elf[6] !== 1 || u16(16) !== 2 || u16(18) !== 183 || u32(20) !== 1 ||
      u16(52) !== 64 || u16(54) !== 56) throw new Error('Expected a little-endian AArch64 ELF executable')
  const entry = u64(24)
  const table = u64(32)
  const count = u16(56)
  if (table < 64 || table + count * 56 > elf.length) throw new Error('Invalid ELF program headers')

  const base = 0x40000000
  const segments = []
  for (let i = 0; i < count; i++) {
    const ph = table + i * 56
    if (u32(ph) !== 1) continue
    const offset = u64(ph + 8)
    const address = u64(ph + 24)
    const bytes = u64(ph + 32)
    const length = u64(ph + 40)
    if (address !== u64(ph + 16) || address < base || address + length > base + ramSize ||
        bytes > length || offset + bytes > elf.length) throw new Error('Invalid ELF load segment')
    if (length === 0) continue
    const end = address + length
    if (segments.some(s => address < s.end && s.address < end)) throw new Error('Overlapping ELF segments')
    segments.push({ address, end, offset, bytes, executable: (u32(ph + 4) & 1) !== 0 })
  }
  if (entry % 4 !== 0 || !segments.some(s =>
    s.executable && entry >= s.address && entry + 4 <= s.address + s.bytes
  )) throw new Error('Invalid ELF entry point')

  const cpu = createCpu(new WebAssembly.Module(wasm), tx)
  const { ram } = cpu
  for (const s of segments) {
    ram.set(elf.subarray(s.offset, s.offset + s.bytes), s.address - base)
    ram.fill(0, s.address - base + s.bytes, s.end - base)
  }
  if (record !== undefined) {
    if (!(record instanceof Uint8Array) || record.length > 16384 + 131072) {
      throw new Error('Invalid boot record')
    }
    ram.set(record, 0x41000000 - base)
  }
  cpu.boot(entry)
  return cpu
}

export function runToHalt(wasm, elf, record, keys) {
  const data = []
  const cpu = createMachine(wasm, elf, byte => {
    if (data.length >= 32768) throw new Error('Guest result too large')
    data.push(byte)
  }, record)
  for (const byte of keys) {
    if (cpu.rx(byte) !== 1) throw new Error('Input exceeds the virtual UART capacity')
  }
  for (let i = 0; i < 300; i++) {
    const status = cpu.step(100000)
    if (status === 2) return Uint8Array.from(data)
    if (status !== 0) throw new Error('Guest stopped at 0x' + (cpu.pc() >>> 0).toString(16))
  }
  throw new Error('Virtual CPU instruction limit reached')
}
