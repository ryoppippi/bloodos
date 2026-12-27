import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bootRecord, serialReader } from '../web/boot.mjs'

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
  for (const allow of [['input'], ['Input', 'Input'], null, 'Clock', ['']]) {
    assert.throws(() => bootRecord({ allow }), /Expected/)
  }
})
