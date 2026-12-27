import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { bootRecord, serialReader } from '../web/boot.mjs'
import { createMachine } from '../web/vm.mjs'

const kernel = readFileSync('build/kernel.elf')
const wasm = readFileSync('build/machine.wasm')
const hello = readFileSync('build/hello.elf')
const upper = readFileSync('build/upper.elf')

function session(record, commands = '', ending = /\nPASS\n$/) {
  const dir = mkdtempSync(join(tmpdir(), 'bloodos-test-'))
  try {
    writeFileSync(join(dir, 'boot.bin'), record)
    const qemu = spawnSync(resolve('qemu.sh'), [resolve('build/kernel.elf'), '-device',
      'loader,file=boot.bin,force-raw=on,addr=0x41000000'], { cwd: dir, input: commands, timeout: 8000 })
    if (qemu.error) throw qemu.error
    assert.equal(qemu.status, 0, qemu.stderr.toString())
    const out = []
    const cpu = createMachine(wasm, kernel, b => out.push(b), record)
    for (const byte of Buffer.from(commands)) assert.equal(cpu.rx(byte), 1)
    let status = 0
    for (let n = 0; n < 300 && status === 0; n++) status = cpu.step(100000)
    const serial = Buffer.from(out)
    assert.equal(status, 2, 'EL' + cpu.el() + ' PC=' + cpu.pc().toString(16) + '\n' + serial.toString().slice(-260))
    assert.deepEqual(serial, qemu.stdout)
    assert.match(serial.toString(), ending)
    return serial
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function batch(program, input = Buffer.alloc(0)) {
  const serial = session(bootRecord({ program, input, batch: true }))
  const frames = []
  const uart = serialReader(() => {}, (tag, bytes) => {
    assert.equal(tag, 'R')
    frames.push(Buffer.from(bytes))
  })
  for (const byte of serial) uart.push(byte)
  uart.end()
  assert.equal(frames.length, 1)
  return [frames[0].readUInt16BE(), frames[0].subarray(2)]
}

test('both boards execute a separate Blood ELF with the same kernel', () => {
  assert.deepEqual(batch(hello), [0, Buffer.from('Hello, BloodOS!\n')])
  assert.deepEqual(batch(upper, Buffer.from('aZ\0b\n')), [0, Buffer.from('AZ\0B\n')])
})

test('a fresh application can run twice without retaining memory', () => {
  const text = session(bootRecord({ program: hello }), 'app\rmem\rapp\rmem\rhalt\r').toString()
  assert.equal(text.match(/Hello, BloodOS!/g)?.length, 2)
  assert.equal(text.match(/50\/64 pages free/g)?.length, 2)
})

function instruction(word) {
  const image = Buffer.from(hello)
  const code = Number(image.readBigUInt64LE(Number(image.readBigUInt64LE(32)) + 8))
  image.writeUInt32LE(word, code)
  return image
}

test('errors stop the app, preserve the console and release every app frame', () => {
  for (const [program, diagnostic] of [
    [Buffer.alloc(1), 'Invalid application ELF.'],
    [Buffer.alloc(0), 'No application loaded.'],
    [instruction(0), 'Application fault.'], // UDF
    [instruction(0xd4200160), 'Application fault.'], // BRK
    [instruction(0x14000000), 'Application time limit reached.'], // B .
  ]) {
    const text = session(bootRecord({ program }), 'app\rmem\ripc 99\rhalt\r').toString()
    assert.ok(text.includes(diagnostic), text)
    assert.match(text, /50\/64 pages free/)
    assert.match(text, /PID 2 replied with 99/)
  }
})

test('console output cannot issue terminal commands or forge a frame', () => {
  const text = session(bootRecord({ program: upper, input: Buffer.from('\x1b\x1e\x1fhey\n') }), 'app\rhalt\r')
  assert.match(text.toString(), /\?\?\?HEY\n/)
})

test('both boards deliver a full 4096-byte stream exactly once', () => {
  const input = Buffer.from('abc\n'.repeat(1024))
  const [code, data] = batch(upper, input)
  assert.equal(code, 0)
  assert.equal(data.toString(), input.toString().toUpperCase())
})

test('a live export and a clean shutdown save the same restorable RAM directory', () => {
  const serial = session(bootRecord({ save: true, live: true }), 'write a one\rsnapshot\rhalt\r')
  const frames = []
  const reader = serialReader(() => {}, (tag, bytes) => {
    assert.equal(tag, 'F')
    frames.push(Buffer.from(bytes))
  })
  for (const byte of serial) reader.push(byte)
  reader.end()
  assert.equal(frames.length, 2)
  assert.deepEqual(frames[0], frames[1])
  const files = frames[0]
  assert.match(session(bootRecord({ files }), 'cat a\rhalt\r').toString(), /blood> cat a\none\n/)
  files[9] ^= 1
  const log = session(bootRecord({ files, save: true }), 'halt\r', /Invalid snapshot\.\nFAIL\n$/)
  assert.doesNotMatch(log.toString(), /blood>|\x1e/)
  assert.doesNotMatch(session(bootRecord(), 'snapshot\rhalt\r').toString(), /\x1e/)
})
