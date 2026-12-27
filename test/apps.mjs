import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { bootRecord, serialReader } from '../web/boot.mjs'
import board from '../cli/qemu.json' with { type: 'json' }
import { createMachine } from '../web/vm.mjs'

const kernel = readFileSync('build/kernel.elf')
const wasm = readFileSync('build/machine.wasm')
const hello = readFileSync('build/hello.elf')
const upper = readFileSync('build/upper.elf')

function session(record, commands = '', ending = /\nPASS\n$/) {
  const dir = mkdtempSync(join(tmpdir(), 'bloodos-test-'))
  try {
    writeFileSync(join(dir, 'boot.bin'), record)
    const qemu = spawnSync(board[0], [...board.slice(1), resolve('build/kernel.elf'), '-device',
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

test('history edits and restores a draft without injecting terminal sequences', () => {
  const input = 'echo recalled\r\x1b[A\x7fX\recho draft\x1b[A\x1b[B!\r' +
    'echo st\x1b[1;5Dill\x1b[C\r\x1bOA\rhalt\r'
  const log = session(bootRecord(), input).toString()
  for (const expected of ['recalleX', 'draft!']) assert.ok(log.includes('\n' + expected + '\n'))
  assert.equal(log.match(/\nstill\n/g)?.length, 2)
  assert.doesNotMatch(log, /Unknown command|\[A|\[B|\[C|\[1;/)
})

test('blank boot memory is distinct from a damaged header', () => {
  const missing = Buffer.alloc(32)
  assert.match(session(missing, 'halt\r').toString(), /blood> halt/)
  for (const offset of [4, 20, 31]) {
    const stray = Buffer.from(missing)
    stray[offset] = 1
    const invalid = session(stray, 'halt\r', /Invalid boot record\.\nFAIL\n$/)
    assert.doesNotMatch(invalid.toString(), /blood> /)
  }
  const padded = bootRecord({ allow: [] })
  padded[24] = 1
  session(padded, 'halt\r', /Invalid boot record\.\nFAIL\n$/)
})

test('numbered live snapshots preserve pending text and never replace a manual save', () => {
  const input = Buffer.concat([
    Buffer.from('write a one\rsnapshot\rwrite a tw'),
    Buffer.of(30, 0x81, 30, 10, 255),
    Buffer.from('o\r'),
    Buffer.of(30, 0, 0, 0, 2),
    Buffer.from('halt\r'),
  ])
  const frames = []
  const reader = serialReader(() => {}, (tag, bytes) => frames.push([tag, Buffer.from(bytes)]))
  for (const byte of session(bootRecord({ live: true }), input)) reader.push(byte)
  reader.end()
  assert.deepEqual(frames.map(([tag]) => tag), ['F', 'S', 'S'])
  assert.equal(frames[1][1].readUInt32BE(), 0x811e0aff)
  assert.equal(frames[2][1].readUInt32BE(), 2)
  assert.deepEqual(frames[1][1].subarray(4), frames[0][1])
  assert.ok(frames[0][1].includes('one'))
  assert.ok(frames[2][1].subarray(4).includes('two'))
  assert.match(session(bootRecord(), 'echo t\x1eext\rhalt\r').toString(), /\ntext\n/)
})

test('four independent stages transfer more than one pipe capacity and commit the result', () => {
  const record = bootRecord({ program: upper, input: Buffer.from('a b\n'.repeat(100)) })
  const log = session(record, 'app | lower | app | wc > counts\rcat counts\r' +
    'echo Hello guest | app > note\recho second >> note\rlower <note | wc\r' +
    'cat note | upper\rcat note | wc -w\rmem\rhalt\r').toString()
  assert.match(log, /cat counts\n100 200 400\n/)
  assert.match(log, /lower <note \| wc\n2 3 19\n/)
  assert.match(log, /cat note \| upper\nHELLO GUEST\nSECOND\n/)
  assert.match(log, /cat note \| wc -w\n3\n/)
  assert.match(log, /\n50\/64 pages free/)
})

test('a failed stage leaves the old file and the shell usable', () => {
  const record = bootRecord({ program: instruction(0), input: Buffer.alloc(513, 65) })
  const log = session(record, 'write memo original\rcat | app | wc >memo\rcat > memo\r' +
    'cat nope | upper >memo\recho hello | lower | >memo\rcat memo\rmem\ripc 0\rhalt\r').toString()
  assert.match(log, /Application fault\./)
  assert.match(log, /Limit is 512 bytes per file\./)
  assert.match(log, /File not found\./)
  assert.match(log, /Invalid pipeline\./)
  assert.match(log, /cat memo\noriginal\n/)
  assert.match(log, /\n50\/64 pages free/)
  assert.match(log, /PID 2 replied with 0/)
})

test('lack of slots rolls back all stages and allows the next job', () => {
  const log = session(bootRecord(), 'run\r'.repeat(5) + 'echo a | upper\rmem\rkill 7\recho a|upper\rmem\rhalt\r').toString()
  assert.match(log, /Not enough free pages or slots\./)
  assert.match(log, /\n15\/64 pages free/)
  assert.match(log, /echo a\|upper\nA\n/)
  assert.match(log, /\n22\/64 pages free/)
})

test('four processes drain a full input and can repeat without retaining pipe bytes', () => {
  const input = Buffer.from('a b\n'.repeat(1024))
  const log = session(bootRecord({ program: upper, input }), 'app|app|app|wc\recho ping|lower\rmem\rhalt\r').toString()
  assert.match(log, /1024 2048 4096\n/)
  assert.match(log, /echo ping\|lower\nping\n/)
  assert.match(log, /\n50\/64 pages free/)
})

test('append refusal keeps all previous bytes and input redirection can replace the same file', () => {
  const log = session(bootRecord({ input: Buffer.alloc(512, 97) }),
    'cat >a\recho hello >>a\rupper <a >a\rcat a | wc -c\rcat a\rhalt\r').toString()
  assert.match(log, /Limit is 512 bytes per file\./)
  assert.match(log, /cat a \| wc -c\n512\n/)
  assert.match(log, /cat a\nA{512}\n/)
})

test('hand-written apps cannot query the task table, send messages or change RAM files', () => {
  for (const [op, arg] of [[4, 2], [6, 0], [8, 0], [10, 0], [24, 97], [25, 0]]) {
    const image = instruction(0xd2800000 + op * 32) // mov x0, #op
    const code = Number(image.readBigUInt64LE(Number(image.readBigUInt64LE(32)) + 8))
    const words = [0xd2800001 + arg * 32, 0xd2800002, 0xd4000001, 0xaa0003e1, 0xd2800040, 0xd4000001]
    words.forEach((word, i) => image.writeUInt32LE(word, code + 4 * (i + 1)))
    const log = session(bootRecord({ program: image, live: true }), 'write a safe\rapp\rcat a\rhalt\r')
    assert.match(log.toString(), /blood> app\nblood> cat a\nsafe\n/)
    assert.doesNotMatch(log.toString(), /\x1e/)
  }
})

test('the Mandelbrot set is computed identically in both guests with only Output', () => {
  const [status, bytes] = batch(readFileSync('build/mandelbrot.elf'))
  assert.equal(status, 0)
  const rows = bytes.toString().trimEnd().split('\n')
  assert.equal(rows.length, 19)
  assert.equal(bytes.length, 1197)
  for (const [index, line] of rows.entries()) {
    assert.equal(line.length, 62)
    assert.equal(line, rows[18 - index])
  }
  assert.match(rows[9], /^\|   @{42,}/)
  assert.match(rows[8], /[#+%oO]/)
})

test('a restricted app cannot read the previous file or commit a partial pipeline', () => {
  const record = bootRecord({ program: upper, allow: ['Output'] })
  const log = session(record, 'write note private\rapp <note | lower >note\rcat note\r' +
    'echo yes | upper\rmem\rhalt\r').toString()
  assert.match(log, /Input denied\./)
  assert.match(log, /cat note\nprivate\n/)
  assert.match(log, /echo yes \| upper\nYES\n/)
  assert.match(log, /\n50\/64 pages free/)
})

test('raw application calls are checked against all four withheld services before execution', () => {
  for (const [operation, service] of [[7, 'Input'], [1, 'Output'], [9, 'Clock'], [3, 'Schedule']]) {
    const image = instruction(0xd2800000 + operation * 32)
    const start = Number(image.readBigUInt64LE(Number(image.readBigUInt64LE(32)) + 8))
    const code = [0xd2800821, 0xd4000001, 0xd2800001, 0xd2800040, 0xd4000001]
    code.forEach((word, i) => image.writeUInt32LE(word, start + 4 * (i + 1)))
    const log = session(bootRecord({ program: image, allow: [] }), 'app\ripc 9\rhalt\r').toString()
    assert.ok(log.includes('app\n' + service + ' denied.\n'), log)
    assert.match(log, /PID 2 replied with 9/)
    const ok = session(bootRecord({ program: image, allow: [service] }), 'app\rhalt\r').toString()
    assert.match(ok, /app\n(A\n)?blood> halt\nPASS\n$/)
  }
})

test('strict boots reject a missing or malformed ELF before the shell can run', () => {
  for (const program of [Buffer.alloc(0), Buffer.of(1, 2, 3), kernel]) {
    const log = session(bootRecord({ program, requireApp: true }), 'halt\r', /Invalid application ELF\.\nFAIL\n$/)
    assert.doesNotMatch(log.toString(), /blood>/)
  }
  const valid = session(bootRecord({ program: hello, requireApp: true }), 'app\rhalt\r')
  assert.match(valid.toString(), /Hello, BloodOS!\n/)
})

test('reused tasks start with clean thread pointers, data and multi-page BSS', () => {
  const program = readFileSync('build/pages.elf')
  const log = session(bootRecord({ program }), 'app\rapp\rmem\rhalt\r').toString()
  assert.match(log, /app\nK\nblood> app\nK\nblood> mem\n50\/64 pages free/)
})

test('external tasks cannot modify text, execute data or access protected memory and counters', () => {
  const program = readFileSync('build/pages.elf')
  const probes = ['text write', 'data fetch', 'stack fetch', 'boot record', 'shared code',
    'stack guard', 'physical time', 'virtual time', 'WFI']
  for (const [i, name] of probes.entries()) {
    const record = bootRecord({ program, input: Buffer.of(i + 1), allow: ['Input'] })
    const log = session(record, 'app\rmem\ripc 7\rhalt\r').toString()
    assert.match(log, /app\nApplication fault\.\nblood> mem\n50\/64 pages free/, name + '\n' + log)
    assert.match(log, /PID 2 replied with 7/)
  }
})
