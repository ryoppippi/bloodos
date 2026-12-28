import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bootRecord, serialReader } from '../web/boot.mjs'
import { session, wasmBoard } from './session.mjs'

const nested = { ending: /\nblood> halt\nPASS\n$/, timeout: 30000, slices: 2500 }

function boards(keys, onTrace) {
  return session(bootRecord(), keys, { ...nested, onTrace }).toString()
}

test('a second EL1 boots inside EL0, suspends mid-line and powers off without touching its parent', () => {
  const out = boards('write key outer\rnest\rwrite key inner\rcat k\x1amem\rcat key\rnest\rey\rfault\rhalt\rcat key\rmem\rhalt\r')
  assert.equal(out.match(/Timer IRQ 30: ABABAB/g)?.length, 2)
  assert.match(out, /\| EL0 kernel read denied\n/)
  assert.match(out, /blood> mem\n43\/64 pages free/)
  assert.match(out, /\| blood> cat key\n\| inner\n/)
  assert.match(out, /\| PID 3 stopped\. Kernel read denied\.\n/)
  assert.match(out, /\| PASS\nBoard powered off\.\nblood> cat key\nouter\nblood> mem\n50\/64 pages free/)
  assert.equal(out.match(/^outer$/gm)?.length, 2)
})

test('fork copies an unfinished command, both sides can write and either can outlive the other', () => {
  let faults
  const out = boards('write flag OUTER\rnest\rwrite flag BORN\rwrite flag \x1a' +
    'fork 1\rfork 3\rfork 4\rnest\rnest 3\rRED\rcat flag\r\x1anest 4\rBLUE\rcat flag\r\x1a' +
    'nest 3\rcat flag\rhalt\rnest 4\rcat flag\rhalt\rcat flag\rmem\rhalt\r', trace => {
    const writes = trace.matchAll(/with ESR 0x24\/0x9200004e\n\.\.\.with FAR (0x[\da-f]+)/g)
    faults = Array.from(writes, match => (Number(match[1]) - 0x42000000) >>> 21).sort()
  })
  // The first boot writes to four fresh blocks. After the fork each side writes to two shared ones.
  assert.deepEqual(faults, [0, 0, 0, 1, 2, 2, 2, 8])
  assert.match(out, /No such board/)
  assert.equal(out.match(/Two boards\./g)?.length, 2)
  assert.equal(out.match(/\| Hello from Blood!/g)?.length, 1)
  assert.match(out, /Forked board 3 as PID 4\. 18 MiB shared until written\./)
  assert.match(out, /\| blood> write flag RED\n/)
  assert.match(out, /\| blood> write flag BLUE\n/)
  assert.deepEqual(out.match(/^\| (?:RED|BLUE)$/gm), ['| RED', '| BLUE', '| RED', '| BLUE'])
  assert.equal(out.match(/Board powered off\./g)?.length, 2)
  assert.match(out, /\nOUTER\nblood> mem\n50\/64 pages free/)
})

test('resuming with CRLF preserves a draft and Ctrl+D belongs to the foreground OS', () => {
  const out = boards('nest\r\necho hel\x1anest 3\r\nlo\r\n\x04echo parent\r\nmem\r\nhalt\r\n')
  assert.match(out, /\| blood> echo hello\n\| hello\n/)
  assert.match(out, /\| PASS\nBoard powered off\.\nblood> echo parent\nparent\n/)
  assert.match(out, /50\/64 pages free/)
})

test('a physical CRLF consumes just one Enter even at the inner prompt', () => {
  const out = boards('nest\r\necho first\r\n\necho second\r\nhalt\r\n\necho outer\r\nhalt\r\n')
  assert.match(out, /\| blood> echo first\n\| first\n\| blood> \n\| blood> echo second\n\| second\n/)
  assert.match(out, /Board powered off\.\nblood> \nblood> echo outer\nouter\n/)
})

test('a survivor can fork again and freeing the last board discards its RAM', () => {
  const out = boards('nest\rwrite x one\r\x1afork 3\rnest 4\rwrite x two\r\x1akill 3\r' +
    'fork 4\rnest 5\rwrite x three\rcat x\r\x1anest 4\rcat x\rhalt\rkill 5\r' +
    'nest\rcat x\rhalt\rmem\rhalt\r')
  assert.match(out, /Forked board 4 as PID 5\./)
  assert.match(out, /\| blood> cat x\n\| three\n/)
  assert.match(out, /\| blood> cat x\n\| two\n/)
  assert.match(out, /\| blood> cat x\n\| File not found\.\n/)
  assert.match(out, /50\/64 pages free/)
})

test('a board window stays private while suspended and after its slot is reused', () => {
  const program = readFileSync('build/pages.elf')
  const record = bootRecord({ program, input: Buffer.of(10), allow: ['Input'] })
  const keys = 'nest\rwrite flag inner\r\x1aapp\rnest 3\rcat flag\r\x1akill 3\rapp\rmem\rhalt\r'
  const log = session(record, keys, nested).toString()
  assert.equal(log.match(/^Application fault\.$/gm)?.length, 2)
  assert.match(log, /\| blood> cat flag\n\| inner\n/)
  assert.match(log, /50\/64 pages free/)
})

test('live exports stay with the outer shell while a board owns the prompt', () => {
  const keys = Buffer.concat([
    Buffer.from('write a outside\rsnapshot\rnest\rwrite a inside\rcat '),
    Buffer.of(30, 0x1a, 4, 13, 10),
    Buffer.from('a\rhalt\rcat a\rhalt\r'),
  ])
  const frames = []
  const text = []
  const reader = serialReader(b => text.push(b), (tag, data) => frames.push([tag, Buffer.from(data)]))
  for (const b of session(bootRecord({ live: true }), keys, nested)) reader.push(b)
  reader.end()
  assert.deepEqual(frames.map(([tag]) => tag), ['F', 'S'])
  assert.equal(frames[1][1].readUInt32BE(), 0x1a040d0a)
  assert.deepEqual(frames[1][1].subarray(4), frames[0][1])
  assert.ok(frames[0][1].includes('outside'))
  assert.ok(!frames[0][1].includes('inside'))
  assert.match(Buffer.from(text).toString(), /\| blood> cat a\n\| inside\n[\s\S]*\nblood> cat a\noutside\n/)
})

test('a new board starts without a trace of the one before it', () => {
  const board = wasmBoard()
  const marker = 'left-behind-by-the-first-machine'
  // The nine blocks that a new board maps. The two spares can keep old bytes, because a copy overwrites all of a spare first.
  const copies = () => [[0x800000, 0x1000000], [0x1200000, 0x1c00000]].reduce((count, [from, to]) => {
    const pool = Buffer.from(board.ram.buffer, board.ram.byteOffset + from, to - from)
    for (let at = pool.indexOf(marker); at >= 0; at = pool.indexOf(marker, at + 1)) count++
    return count
  }, 0)
  const nested = count => () => (board.text().match(/^\| BloodOS \| Type help for commands\.$/gm)?.length ?? 0) === count

  board.send('nest\r', nested(1))
  assert.equal(board.send(`write a ${marker}\r\x1afork 3\rnest 4\rwrite b ${marker}\r\x1akill 3\rkill 4\r`), 1)
  assert.ok(copies() > 0, 'The marker never reached memory')
  board.send('nest\r', nested(2))
  assert.equal(copies(), 0)
  assert.equal(board.send('ls\rhalt\rhalt\r'), 2)
  assert.match(board.text(), /\| No RAM files\.\n/)
})
