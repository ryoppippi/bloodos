import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createFrontend } from '../web/frontend.mjs'
import { test } from 'node:test'
import { bootRecord, serialReader, witnessKeys, witnessResult } from '../web/boot.mjs'

test('boot sections stay disjoint at capacity', () => {
  const program = Buffer.alloc(131072, 0x7f)
  const input = Buffer.alloc(4096, 13)
  const files = Buffer.alloc(8192, 0xf4)
  const record = Buffer.from(bootRecord({ program, input, files, batch: true, save: true }))
  assert.equal(record.subarray(0, 4).toString(), 'BOS1')
  assert.deepEqual([4, 8, 12, 16].map(i => record.readUInt32LE(i)), [3, 131072, 4096, 8192])
  assert.deepEqual(record.subarray(32, 4128), input)
  assert.deepEqual(record.subarray(8192, 16384), files)
  assert.deepEqual(record.subarray(16384), program)
  for (const [key, bytes] of Object.entries({ program, input, files })) {
    assert.throws(() => bootRecord({ [key]: Buffer.alloc(bytes.length + 1) }), /exceeds/)
  }
})

test('guest data frames round-trip every byte without becoming terminal input', () => {
  const raw = Buffer.from(Array.from({ length: 256 }, (_, i) => i))
  const received = []
  const text = []
  const uart = serialReader(byte => text.push(byte), (tag, data) => received.push([tag, Buffer.from(data)]))
  for (const byte of Buffer.from('a\x1eR' + raw.toString('hex') + '\x1fb\x1eF1234\x1f')) uart.push(byte)
  uart.end()
  assert.equal(Buffer.from(text).toString(), 'ab')
  assert.deepEqual(received, [['R', raw], ['F', Buffer.from([0x12, 0x34])]])
  for (const bad of ['R00', 'R0\x1f', 'Xm\x1f', 'Rxx\x1f', 'F\x1e', 'F' + '00'.repeat(8193), 'S' + '00'.repeat(8197)]) {
    const reader = serialReader(assert.fail, assert.fail)
    assert.throws(() => {
      for (const byte of Buffer.from('\x1e' + bad)) reader.push(byte)
      reader.end()
    }, /frame/)
  }
})

test('an explicit empty grant is distinct from a legacy boot and malformed lists fail closed', () => {
  for (let mask = 0; mask < 16; mask++) {
    const allow = ['Input', 'Output', 'Clock', 'Schedule'].filter((name, i) => mask & (1 << i))
    const header = Buffer.from(bootRecord({ allow }))
    assert.equal(header.readUInt32LE(4), 8)
    assert.equal(header.readUInt32LE(20), mask)
  }
  for (const allow of [['input'], ['Input', 'Input'], null, 'Clock', [''], Array(1), ['Input,Clock'], [null]]) {
    assert.throws(() => bootRecord({ allow }), /Expected/)
  }
})

test('the import-free console preserves edits and partial rows across packet boundaries', () => {
  const module = new WebAssembly.Module(readFileSync('build/frontend.wasm'))
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  const ui = createFrontend(module)
  ui.reset()
  assert.deepEqual(ui.edit('hellp', 'hello\n'), { bytes: Uint8Array.of(127, 111, 13), skipped: false })
  assert.deepEqual(ui.edit('', '“Hi” 🩸'), { bytes: Uint8Array.from(Buffer.from('"Hi" ')), skipped: true })
  assert.equal(ui.edit('a'.repeat(4096), 'b'.repeat(4096)).bytes.length, 8192)
  assert.throws(() => ui.edit('', 'a'.repeat(4097)), /full/)
  const rows = []
  const receive = text => ui.receive(Buffer.from(text), row => rows.push(row))
  assert.deepEqual(receive('ab\x1b['), { text: 'ab', column: 2 })
  assert.deepEqual(receive('0m\rc\n'), { text: '', column: 0 })
  assert.deepEqual(rows, ['cb'])
  const tail = receive('x'.repeat(32769))
  assert.equal(rows.length, 65)
  assert.ok(rows.slice(1).every(row => row === 'x'.repeat(512)))
  assert.deepEqual(tail, { text: 'x', column: 1 })
  ui.reset()
  assert.deepEqual(receive('ok'), { text: 'ok', column: 2 })
})

test('snapshot identifiers round-trip the entire non-zero unsigned range', () => {
  const ui = createFrontend(new WebAssembly.Module(readFileSync('build/frontend.wasm')))
  for (const id of [1, 0x7fffffff, 0x80000000, 0xffffffff]) {
    const request = ui.snapshotRequest(id)
    assert.equal(request[0], 30)
    const frame = new Uint8Array(13)
    frame.set(request.subarray(1))
    assert.equal(ui.snapshotId(frame), id)
  }
  assert.throws(() => ui.snapshotId(new Uint8Array(13)), /Unexpected/)
  for (const invalid of [-1, 0, 1.5, 0x100000001, '5']) {
    assert.throws(() => ui.snapshotRequest(invalid), /Reboot/)
  }
})

test('independent readers and successive boot records cannot leak data to one another', () => {
  const frames = []
  const a = serialReader(assert.fail, (tag, bytes) => frames.push([tag, ...bytes]))
  const b = serialReader(assert.fail, (tag, bytes) => frames.push([tag, ...bytes]))
  for (const byte of Buffer.from('\x1eR0')) a.push(byte)
  for (const byte of Buffer.from('\x1eF1234\x1f')) b.push(byte)
  for (const byte of Buffer.from('0\x1f')) a.push(byte)
  assert.deepEqual(frames, [['F', 18, 52], ['R', 0]])
  const full = bootRecord({ input: Uint8Array.of(1), files: Uint8Array.of(2), program: Uint8Array.of(3) })
  assert.ok(bootRecord().subarray(4).every(b => b === 0))
  assert.deepEqual([full[32], full[8192], full[16384]], [1, 2, 3])
})

test('replay refuses a missing counterexample, an unrelated difference or incomplete serial output', () => {
  const end = Buffer.from('blood> cat b >> a\nLimit is 512 bytes per file.\nblood> ls\na  1 B\nb  512 B\nblood> cat a\nx\nblood> halt\nPASS\n')
  const damaged = Buffer.from(end.toString().replace('1 B', '0 B').replace('\nx\n', '\n'))
  assert.throws(() => witnessResult(end, end, true), /reproduce/)
  assert.throws(() => witnessResult(Buffer.concat([Buffer.from('z'), end]), Buffer.concat([Buffer.from('q'), damaged]), true), /reproduce/)
  assert.throws(() => witnessResult(damaged, end, true), /reproduce/)
  assert.throws(() => witnessResult(end, damaged, false), /reproduce/)
  assert.throws(() => witnessResult(end, damaged.subarray(0, -1), true), /reproduce/)
  assert.throws(() => witnessResult(Buffer.alloc(8193), damaged, true), /Unexpected/)
  assert.throws(() => witnessResult(end, Buffer.alloc(8193), true), /Unexpected/)
  assert.throws(() => witnessKeys(2), /Expected/)
  assert.deepEqual(witnessResult(end, damaged, true), { left: 1, right: 0, first: end.indexOf('1 B') })
})
