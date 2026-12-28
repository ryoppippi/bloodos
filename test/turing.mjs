import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bootRecord, serialReader } from '../web/boot.mjs'
import { session } from './session.mjs'
import { runToHalt } from '../web/vm.mjs'

const kernel = readFileSync('build/kernel.elf')
const wasm = readFileSync('build/machine.wasm')
const program = readFileSync('build/turing.elf')

function run(input, both = false) {
  const record = bootRecord({ program, input: Buffer.from(input), batch: true })
  const serial = both ? session(record) : runToHalt(wasm, kernel, record, [])
  const frames = []
  const reader = serialReader(() => {}, (tag, bytes) => frames.push(Buffer.from(bytes)))
  for (const byte of serial) reader.push(byte)
  reader.end()
  assert.equal(frames.length, 1)
  return [frames[0].readUInt16BE(), frames[0].subarray(2).toString()]
}

// The same machine on an unbounded tape, one row per step.
function model(table) {
  const rules = table.split('_')
  const tape = new Set()
  const rows = []
  let head = 0, state = 'A', steps = 0
  const row = () => rows.push('|' + Array.from({ length: 32 }, (_, i) => i - 16 === head ? '@' : tape.has(i - 16) ? '#' : ' ').join('') + '|')
  while (state !== 'H') {
    row()
    const rule = rules[state.charCodeAt() - 65].slice(tape.has(head) ? 3 : 0)
    tape[rule[0] === '1' ? 'add' : 'delete'](head)
    head += rule[1] === 'R' ? 1 : -1
    state = rule[2]
    steps++
  }
  row()
  return rows.join('\n') + `\nHalted after ${steps} steps. Ones left: ${tape.size}.\n`
}

test('busy beavers reach their known scores on both boards', () => {
  const [status, text] = run('bb4\n', true)
  assert.equal(status, 0)
  assert.equal(text, model('1RB1LB_1LA0LC_1RH1LD_1RD0RA'))
  assert.match(text, /Halted after 107 steps\. Ones left: 13\.\n$/)
  assert.deepEqual(run('1RB1LB_1LA1RH'), [0, model('1RB1LB_1LA1RH')])
  assert.match(run('1RB1RH_1LB0RC_1LC1LA')[1], /Halted after 21 steps\. Ones left: 5\.\n$/)
})

test('an undefined rule halts, an endless machine is stopped and bad tables are refused', () => {
  assert.match(run('1RB---_0LA0LA')[1], /Halted after 3 steps\. Ones left: 1\.\n$/)
  const [status, text] = run('1RA1RA')
  assert.equal(status, 0)
  assert.match(text, /No halt in 4000 steps\.\n$/)
  for (const input of ['junk', '1RB', '1RB1L', '1RB1RC_1LA1RH', '2RA1RA', '1XA1RA', '1RA'.repeat(13), 'A'.repeat(65)]) assert.equal(run(input)[0], 2, input)
})
