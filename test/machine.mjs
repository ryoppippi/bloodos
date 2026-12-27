import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import qemu from '../cli/qemu.json' with { type: 'json' }
import { createCpu, createMachine } from '../web/vm.mjs'

const wasm = readFileSync('build/machine.wasm')
const kernel = readFileSync('build/kernel.elf')
const module = new WebAssembly.Module(wasm)

function drive(cpu) {
  for (let i = 0; i < 500; i++) {
    const status = cpu.step(50000)
    if (status === 1 || status === 2) return status
    if (status !== 0) {
      const hex = n => '0x' + (n >>> 0).toString(16)
      assert.fail(`status ${status} at EL${cpu.el()} ${hex(cpu.pc())}, instruction ${hex(cpu.instruction())}`)
    }
  }
  assert.fail('Guest did not stop or wait for input')
}

test('the zero-filled guest RAM stays out of the download', () => {
  assert.ok(wasm.byteLength < 1024 * 1024, `Unexpectedly large machine (${wasm.byteLength} bytes)`)
})

test('the CPU imports no host functions and starts with empty RAM', () => {
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  const cpu = createCpu(module, assert.fail)
  const { ram } = cpu
  assert.equal(ram.length, 32 << 20)
  assert.equal(ram.some(Boolean), false)
  new DataView(ram.buffer, ram.byteOffset).setUint32(0, 0xffffffff, true)
  cpu.boot(0x40000000)
  assert.equal(cpu.step(0), 0)
  for (let i = 0; i < 1024; i++) assert.equal(cpu.rx(i), 1)
  assert.equal(cpu.rx(0), 0)
  assert.equal(cpu.step(1), 3)
  assert.equal(cpu.pc(), 0x40000000)
  assert.equal(cpu.instruction() >>> 0, 0xffffffff)
  assert.equal(cpu.step(100), 3)
  cpu.boot(0x42000000)
  assert.equal(cpu.step(10), 4)
})

test('serial output preserves the budget even when the final byte is zero', () => {
  const bytes = []
  const cpu = createCpu(module, byte => bytes.push(byte))
  const memory = new DataView(cpu.ram.buffer, cpu.ram.byteOffset)
  const pair = [0xd2a12000, 0x52801fe1, 0xb900001f, 0xb9000001, 0x17fffffe]
  pair.forEach((instruction, index) => memory.setUint32(index * 4, instruction, true))
  const entry = 0x40000000
  cpu.boot(entry)
  assert.equal(cpu.step(3), 0)
  assert.deepEqual(bytes, [0])
  assert.equal(cpu.pc(), entry + 12)
  assert.equal(cpu.step(0), 0)
  assert.deepEqual(bytes, [0])
  assert.equal(cpu.step(4), 0)
  assert.deepEqual(bytes, [0, 255, 0, 255])
  assert.equal(cpu.pc(), entry + 16)
  assert.equal(cpu.step(1), 0)
  assert.equal(cpu.pc(), entry + 8)
})

test('the loader rejects invalid headers, addresses, overlapping segments and truncated images', () => {
  const load = image => createMachine(wasm, image, assert.fail)
  const header = Number(kernel.readBigUInt64LE(32))
  const second = header + 56
  for (const mutate of [
    image => image.writeUInt8(0, 0),
    image => image.writeUInt16LE(62, 18),
    image => image.writeUInt16LE(0, 54),
    image => image.writeUInt16LE(129, 56),
    image => image.writeBigUInt64LE(0xffffffffffffffffn, 32),
    image => image.writeBigUInt64LE(0x40080001n, 24),
    image => image.writeBigUInt64LE(0x42000000n, header + 24),
    image => image.writeBigUInt64LE(0n, header + 40),
    image => {
      image.writeBigUInt64LE(0x40080000n, second + 16)
      image.writeBigUInt64LE(0x40080000n, second + 24)
    },
  ]) {
    const image = Buffer.from(kernel)
    mutate(image)
    assert.throws(() => load(image), /ELF/)
  }
  for (const length of [0, 8, 64, 4096]) assert.throws(() => load(kernel.subarray(0, length)), /ELF/)
})

test('the board stages sliced ELF images and records without publishing a detached RAM view', () => {
  const source = Buffer.concat([Buffer.alloc(7), kernel, Buffer.alloc(12, 123)])
  const record = Buffer.alloc(16384 + 131072, 37)
  const cpu = createMachine(wasm, source.subarray(7, 7 + kernel.length), assert.fail, record)
  record.fill(0)
  assert.equal(cpu.pc(), Number(kernel.readBigUInt64LE(24)))
  assert.equal(cpu.ram.byteLength, 32 << 20)
  assert.equal(cpu.ram[0x1000000], 37)
  assert.equal(cpu.ram[0x1000000 + record.length - 1], 37)
  assert.equal(cpu.ram[0x1000000 + record.length], 0)
  assert.throws(() => createMachine(wasm, kernel, assert.fail, Buffer.alloc(record.length + 1)), /boot record/)
  assert.throws(() => createMachine(wasm, kernel, assert.fail, []), /boot record/)
  assert.throws(() => createMachine(wasm, Buffer.alloc(0), assert.fail), /ELF/)
  assert.throws(() => createMachine(wasm, Buffer.alloc((32 << 20) + 1), assert.fail), /ELF/)
})

test('the board rejects an ELF load into the supplied boot record', () => {
  const collision = Buffer.from(kernel)
  const second = Number(kernel.readBigUInt64LE(32)) + 56
  assert.equal(kernel.readUInt32LE(second), 1)
  collision.writeBigUInt64LE(0x41000000n, second + 16)
  collision.writeBigUInt64LE(0x41000000n, second + 24)
  assert.throws(() => createMachine(wasm, collision, assert.fail, Buffer.of(1)), /boot record/)
})

test('the same guest echoes edited serial input byte for byte on QEMU and Wasm', () => {
  const serial = []
  const cpu = createMachine(wasm, kernel, byte => serial.push(byte))
  assert.equal(cpu.el(), 1)
  assert.equal(cpu.pc(), Number(kernel.readBigUInt64LE(24)))
  assert.equal(drive(cpu), 1)
  assert.ok(cpu.ticks() >= 6)
  assert.equal(cpu.instruction() >>> 0, 0xd503207f)
  const sleeping = cpu.pc()
  assert.equal(cpu.step(100000), 1)
  assert.equal(cpu.pc(), sleeping)
  for (const byte of readFileSync('build/input.bin')) assert.equal(cpu.rx(byte), 1)
  assert.equal(drive(cpu), 2)
  assert.equal(cpu.el(), 1)
  assert.equal(cpu.step(1), 2)
  assert.deepEqual(Buffer.from(serial), readFileSync('build/serial.log'))
})

test('QEMU and Wasm agree on the syndrome, saved PC and fault address of seven exceptions', () => {
  const serial = []
  const cpu = createMachine(wasm, readFileSync('build/exceptions.elf'), byte => serial.push(byte))
  assert.equal(drive(cpu), 2)
  assert.equal(cpu.ticks(), 0)
  const expected = readFileSync('build/exceptions.log', 'ascii')
  assert.equal(expected.trim().split('\n').length, 7)
  assert.match(expected, / 0000008000000000\n/)
  assert.match(expected, / fffffffffffff000\n/)
  assert.equal(Buffer.from(serial).toString('ascii'), expected)
})

test('typing between worker slices preserves round-robin order', () => {
  let serial = ''
  const cpu = createMachine(wasm, kernel, byte => { serial += String.fromCharCode(byte) })
  function send(text) {
    for (const byte of Buffer.from(text)) assert.equal(cpu.rx(byte), 1)
  }
  function until(ready) {
    for (let i = 0; i < 12000; i++) {
      if (ready()) return
      assert.ok(cpu.step(500) <= 1)
    }
    assert.fail('No progress during input: ' + serial)
  }
  assert.equal(drive(cpu), 1)
  send('run\rrun\r')
  until(() => serial.includes('PID 4') && serial.endsWith('blood> '))
  for (let i = 0; i < 20; i++) {
    cpu.step(2000)
    const before = serial.length
    send('a')
    until(() => serial.length > before)
  }
  send('\x03ps\rhalt\r')
  assert.equal(drive(cpu), 2)
  const slices = Array.from(serial.matchAll(/primes +ready +(\d+)/g), hit => Number(hit[1]))
  assert.equal(slices.length, 2)
  assert.ok(slices.every(n => n >= 20), `Worker lost turns during input: ${slices}`)
})

test('both boards charge eight guest milliseconds for a fixed 8,192-instruction loop', () => {
  const file = 'build/clock.elf'
  const result = spawnSync(qemu[0], [...qemu.slice(1), file], { timeout: 10000 })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr.toString())
  assert.equal(result.stdout.toString(), '8')
  const bytes = []
  const cpu = createMachine(wasm, readFileSync(file), b => bytes.push(b))
  assert.equal(drive(cpu), 2)
  assert.deepEqual(Buffer.from(bytes), result.stdout)
})

function compareSession(input) {
  const board = spawnSync(qemu[0], [...qemu.slice(1), 'build/kernel.elf'], { input, timeout: 10000 })
  if (board.error) throw board.error
  assert.equal(board.status, 0, board.stderr.toString())
  const output = []
  const cpu = createMachine(wasm, kernel, byte => output.push(byte))
  assert.equal(drive(cpu), 1)
  for (const byte of Buffer.from(input)) assert.equal(cpu.rx(byte), 1)
  assert.equal(drive(cpu), 2)
  assert.deepEqual(Buffer.from(output), board.stdout)
  const serial = board.stdout.toString()
  assert.ok(serial.endsWith('\nPASS\n'), serial)
  return serial
}

test('a full process table recovers without reviving an old PID on either machine', () => {
  const log = compareSession('run\r'.repeat(6) +
    'run\rfault\rmem\rkill 4\rfault\rrun primes\rkill 4\ripc 0\r' +
    'kill 3\rkill 5\rkill 6\rkill 7\rkill 8\rkill 10\rmem\rhalt\r')
  assert.equal(log.match(/No free process slot\./g).length, 2)
  assert.match(log, /\n8\/64 pages free/)
  assert.match(log, /PID 9 stopped\. Kernel read denied\./)
  assert.match(log, /Started primes, PID 10\nblood> kill 4\nNo such process\./)
  assert.match(log, /PID 2 replied with 0/)
  assert.match(log, /\n50\/64 pages free/)
})

test('overlong input never performs a partial write and Ctrl-D closes the same clean session', () => {
  const limit = 'x'.repeat(85)
  const log = compareSession('write note ' + limit + '\r\nwrite note ' + limit + 'y\r' +
    'write note ' + 'z'.repeat(86) + '\rcat note\ripc 4294967296\r' +
    'halt\x03echo ' + 'e'.repeat(91) + '\r\x04')
  assert.equal(log.match(/Line too long\. Limit is 96 bytes\./g).length, 2)
  assert.ok(log.includes('blood> cat note\n' + limit + '\n'))
  assert.match(log, /Expected 0 to 4294967295\./)
  assert.match(log, /halt\^C\nblood> echo e{91}\ne{91}\n/)
})

test('the freestanding memory routines return their destination and touch only the requested bytes', () => {
  const cpu = createMachine(wasm, readFileSync('build/runtime.elf'), assert.fail)
  const base = 0x40000000
  const ram = Buffer.from(cpu.ram.buffer, cpu.ram.byteOffset, cpu.ram.length)
  const args = ram.subarray(0x1000, 0x1028)
  const source = ram.subarray(0x2000, 0x2000 + 4112)
  const target = ram.subarray(0x4000 - 16, 0x4000 + 4128)
  const pattern = Buffer.from(Array.from({ length: source.length }, (_, i) => (i * 13) & 255))
  const expected = Buffer.alloc(target.length)
  pattern.copy(source)
  for (const size of [...Array.from({ length: 34 }, (_, i) => i), 63, 64, 65, 4096]) {
    for (let dst = 0; dst <= 8; dst++) {
      for (let src = -2; src <= 8; src++) {
        const copy = src >= 0
        const data = copy ? base + 0x2000 + src : src === -1 ? 0 : 0xdeadbe37
        const start = base + 0x4000 + dst
        target.fill(0xa5)
        expected.fill(0xa5)
        if (copy) pattern.copy(expected, 16 + dst, src, src + size)
        else expected.fill(data & 255, 16 + dst, 16 + dst + size)
        args.fill(0)
        for (const [i, value] of [start, data, size, Number(copy)].entries()) {
          args.writeBigUInt64LE(BigInt(value), 8 * i)
        }
        cpu.boot(0x40080000)
        assert.equal(cpu.step(50000), 2)
        assert.equal(args.readBigUInt64LE(32), BigInt(start))
        assert.deepEqual(target, expected)
        assert.deepEqual(source, pattern)
      }
    }
    for (const [from, to] of [[0, 0], [0, 1], [1, 0], [0, 8], [8, 0], [0, 16], [16, 0]]) {
      pattern.copy(source)
      const moved = Buffer.from(pattern)
      moved.copyWithin(to, from, from + size)
      const start = base + 0x2000 + to
      for (const [i, value] of [start, base + 0x2000 + from, size, 2].entries()) {
        args.writeBigUInt64LE(BigInt(value), 8 * i)
      }
      cpu.boot(0x40080000)
      assert.equal(cpu.step(50000), 2)
      assert.equal(args.readBigUInt64LE(32), BigInt(start))
      assert.deepEqual(source, moved)
    }
    pattern.copy(source)
  }
})
