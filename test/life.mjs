import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import board from '../cli/qemu.json' with { type: 'json' }
import { bootRecord, serialReader } from '../web/boot.mjs'
import { runToHalt } from '../web/vm.mjs'

const kernel = readFileSync('build/kernel.elf')
const wasm = readFileSync('build/machine.wasm')
const program = readFileSync('build/life.elf')

function parity(record, serial) {
  const cwd = mkdtempSync(join(tmpdir(), 'bloodos-life-'))
  try {
    writeFileSync(join(cwd, 'boot.bin'), record)
    const output = execFileSync(board[0], [...board.slice(1), resolve('build/kernel.elf'), '-device',
      'loader,file=boot.bin,force-raw=on,addr=0x41000000'], { cwd, input: '', timeout: 8000 })
    assert.deepEqual(output, Buffer.from(serial))
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

function life(input, { status = 0, both = false } = {}) {
  const record = bootRecord({ program, input: Buffer.from(input), batch: true })
  const serial = runToHalt(wasm, kernel, record, [])
  if (both) parity(record, serial)
  const frames = []
  const reader = serialReader(() => {}, (tag, bytes) => {
    assert.equal(tag, 'R')
    frames.push(Buffer.from(bytes))
  })
  for (const byte of serial) reader.push(byte)
  reader.end()
  assert.equal(frames.length, 1)
  assert.equal(frames[0].readUInt16BE(), status, JSON.stringify(input.slice(-46)))
  return frames[0].subarray(2).toString()
}

function render(generation, alive) {
  let text = 'Life ' + String(generation).padStart(8, '0') + '\n'
  for (let y = 0; y < 18; y++) {
    for (let x = 0; x < 24; x++) text += alive(x, y) ? '#' : '.'
    text += '\n'
  }
  return text
}

function advance(board, both = false) {
  const [header, ...rows] = board.split('\n')
  const next = render((Number(header.slice(5)) + 1) % 100000000, (x, y) => {
    let neighbours = 0
    for (const dy of [-1, 0, 1]) {
      for (const dx of [-1, 0, 1]) {
        if ((dx || dy) && rows[(y + dy + 18) % 18][(x + dx + 24) % 24] === '#') neighbours++
      }
    }
    return neighbours === 3 || (neighbours === 2 && rows[y][x] === '#')
  })
  assert.equal(life(board, { both }), next)
  return next
}

test('Life starts in the city and advances named seeds', () => {
  const city = life('')
  assert.equal(city, life('city\n'))
  const acorn = life('acorn')
  for (const seed of [city, acorn]) {
    assert.match(seed, /^Life 00000000\n(?:[.#]{24}\n){18}$/)
    assert.ok(seed.includes('#'))
    advance(seed)
  }
  assert.equal(acorn.match(/#/g).length, 7)
  assert.notEqual(city, acorn)
  assert.equal(life('empty'), render(0, () => false))
})

test('a glider travels one cell south-east in four generations', () => {
  let board = life('glider\n')
  const shape = ['.#.', '..#', '###']
  assert.equal(board, render(0, (x, y) => shape[y - 1]?.[x - 1] === '#'))
  for (let i = 0; i < 4; i++) board = advance(board)
  assert.equal(board, render(4, (x, y) => shape[y - 2]?.[x - 2] === '#'))
})

test('the pulsar has period three', () => {
  const seed = life('pulsar')
  assert.match(seed, /^Life 00000000\n(?:[.#]{24}\n){18}$/)
  const first = advance(seed)
  assert.notEqual(first.slice(14), seed.slice(14))
  assert.equal(advance(advance(first)).slice(14), seed.slice(14))
})

test('edits apply in order and both machines evolve across both seams at rollover', () => {
  const blank = render(99999999, () => false)
  const wrapped = render(99999999, (x, y) =>
    (y === 17 && x === 0) || (y === 0 && x === 1) || (y === 1 && [23, 0, 1].includes(x)))
  assert.equal(life(blank + '*2317\n'), wrapped)
  const edited = life(wrapped + '-0017+0017+0709+0709-0709-0100+1211+2317\n')
  assert.equal(edited, render(99999999, (x, y) =>
    (y === 17 && [23, 0].includes(x)) || (y === 1 && [23, 0, 1].includes(x)) || (x === 12 && y === 11)))
  advance(wrapped, true)
})

test('malformed seeds, boards and edit batches exit with status 2 and no output', () => {
  const blank = render(0, () => false)
  for (const input of [
    'unknown', 'city\n\n', 'glider\0', blank.slice(0, -1), blank.replace('0', 'x'),
    blank.replace('.', '?'), blank.replace('.\n', '..'),
    ...['\n', '+2400\n', '*0018\n', '+00a1\n', '+0000!0000\n', '-001\n', '+0000',
      '+0000\nx', '+0000'.repeat(9) + '\n'].map(suffix => blank + suffix),
  ]) assert.equal(life(input, { status: 2 }), '')
})
