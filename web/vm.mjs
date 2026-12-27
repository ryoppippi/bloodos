const ramSize = 32 << 20

export function createCpu(module, tx, boot) {
  const { exports: core } = new WebAssembly.Instance(module)
  core.__wasm_call_ctors()
  const state = core.blood_alloc(core.state_size(), 16) >>> 0
  const start = core.blood_alloc(ramSize, 16) >>> 0
  if (!state || !start) throw new Error('Unable to allocate guest memory')
  if (boot) {
    const { elf, record } = boot
    const source = core.blood_alloc(elf.length + record.length, 16) >>> 0
    if (!source) throw new Error('Unable to stage kernel ELF')
    const bytes = new Uint8Array(core.memory.buffer)
    bytes.set(elf, source)
    bytes.set(record, source + elf.length)
    const entry = core.load_kernel(start, ramSize, source, elf.length, source + elf.length, record.length)
    if (entry < 0x40000000) {
      const errors = [
        'Invalid ELF image', 'Expected a little-endian AArch64 ELF executable',
        'Invalid ELF program headers', 'Invalid ELF load segment', 'Overlapping ELF segments',
        'Invalid ELF entry point', 'Invalid or overlapping boot record', 'Invalid guest RAM size',
      ]
      throw new Error(errors[entry] ?? 'Invalid ELF image')
    }
    core.boot(state, entry)
  }
  // Allocating the staging buffer can grow memory and detach earlier views.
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

export function createMachine(wasm, elf, tx, record = new Uint8Array()) {
  if (!(elf instanceof Uint8Array) || !elf.length || elf.length > ramSize) throw new Error('Invalid ELF image')
  if (!(record instanceof Uint8Array) || record.length > 16384 + 131072) throw new Error('Invalid boot record')
  return createCpu(new WebAssembly.Module(wasm), tx, { elf, record })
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
