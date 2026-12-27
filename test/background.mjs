import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bootRecord } from '../web/boot.mjs'
import { createMachine } from '../web/vm.mjs'
import { session } from './session.mjs'

const nested = { ending: /\nblood> halt\nPASS\n$/, timeout: 60000, slices: 5000 }
const slicesOf = (text, pid) => Array.from(text.matchAll(new RegExp(`^${pid}    board   \\w+ +(\\d+)`, 'gm')), m => Number(m[1]))
const wait = 'ipc 1\r'.repeat(12)

test('output from an interrupted command appears once, wherever the attach lands', () => {
  const keys = 'nest\recho hello | upper | wc -c\r\x1abg 3\recho parent\r' + wait +
    'nest 3\recho tail\rhalt\rmem\rhalt\r'
  session(bootRecord(), keys, { ...nested, check(text) {
    assert.match(text, /^Board PID 3 runs in the background\. Return with nest 3\.$/m)
    assert.match(text, /^parent$/m)
    assert.equal(text.match(/^\| 6$/gm)?.length, 1)
    assert.match(text, /^\| 6\n\| blood> echo tail\n\| tail\n/m)
    assert.doesNotMatch(text, /output dropped/)
    assert.match(text, /50\/64 pages free/)
  } })
})

test('a detached board stops until bg gives it time', () => {
  const keys = 'nest\rrun\r\x1aps\r' + wait + 'ps\rbg 3\rps\r' + wait + 'ps\rkill 3\rmem\rhalt\r'
  session(bootRecord(), keys, { ...nested, check(text) {
    const [before, still, started, later] = slicesOf(text, 3)
    assert.equal(before, still)
    assert.ok(later > started, `${started} to ${later} slices`)
    assert.match(text, /^3    board   ready  \d+    0\/9 shared, live$/m)
    assert.match(text, /50\/64 pages free/)
  } })
})

test('a running board forks and either copy can stop its work without affecting the other', () => {
  const keys = 'write f OUTER\rnest\rrun\rps\r\x1abg 3\r' + wait + 'fork 3\rps\r' + wait + 'ps\r' +
    'nest 3\rps\rkill 3\rwrite f RED\r\x1anest 4\rps\rkill 3\rwrite f BLUE\r\x1a' +
    'nest 3\rps\rcat f\rhalt\rnest 4\rcat f\rhalt\rcat f\rmem\rhalt\r'
  session(bootRecord(), keys, { ...nested, check(text) {
    assert.match(text, /Forked board 3 as PID 4\./)
    for (const pid of [3, 4]) {
      const [first, last] = slicesOf(text, pid)
      assert.ok(last > first, `PID ${pid}: ${first} to ${last} slices`)
    }
    assert.equal(text.match(/^\| Stopped PID 3$/gm)?.length, 2)
    // A fork copies the log, so the first value can appear on both consoles.
    const progress = new Set(Array.from(text.matchAll(/^\| 3    primes .* (\d+)$/gm), m => Number(m[1])))
    assert.equal(progress.size, 3)
    assert.equal(Math.min(...progress), [...progress][0])
    assert.deepEqual(text.match(/^(?:\| )?(?:RED|BLUE|OUTER)$/gm), ['| RED', '| BLUE', 'OUTER'])
    assert.match(text, /50\/64 pages free/)
  } })
})

test('nest shows how a background board ended, whether or not it has finished yet', () => {
  const keys = 'nest\recho bye\rhalt\r\x1abg 3\r' + wait + 'nest 3\rnest 3\rmem\rhalt\r'
  session(bootRecord(), keys, { ...nested, check(text) {
    assert.match(text, /^Board PID 3 runs in the background\./m)
    assert.equal(text.match(/^\| PASS\nBoard powered off\.$/gm)?.length, 1)
    assert.equal(text.match(/^No such board\. Try ps\.$/gm)?.length, 1)
    assert.match(text, /50\/64 pages free/)
  } })
})

function wasmBoard() {
  let text = ''
  const cpu = createMachine(readFileSync('build/machine.wasm'), readFileSync('build/kernel.elf'),
    b => { text += String.fromCharCode(b) }, bootRecord())
  return {
    text: () => text,
    // Status 1 means that nothing is left to schedule, including a background board.
    send(keys, until = () => false) {
      for (const byte of Buffer.from(keys)) assert.equal(cpu.rx(byte), 1)
      let status = 0
      for (let n = 0; n < 50000 && status === 0 && !until(); n++) status = cpu.step(10000)
      return status
    },
  }
}

test('a finished board holds its output and memory until someone collects it', () => {
  const board = wasmBoard()
  assert.equal(board.send('nest\recho bye | upper | wc -c\rhalt\r\x1abg 3\r'), 1)
  const mark = board.text().length
  assert.equal(board.send('ps\rbg 3\rfork 3\rmem\rnest 3\rmem\rhalt\r'), 2)
  const rest = board.text().slice(mark)
  assert.match(rest, /^3    board   done +\d+    0\/9 shared$/m)
  assert.equal(rest.match(/^No such board\. Try ps\.$/gm)?.length, 2)
  assert.match(rest, /43\/64 pages free[^]*\| PASS\nBoard powered off\.\nblood> mem\n50\/64 pages free/)
  assert.equal(board.text().match(/^\| 4$/gm)?.length, 1)
})

test('detaching late in a long line keeps all of it', () => {
  const board = wasmBoard()
  const seen = pattern => () => pattern.test(board.text())
  // The monitor looks for keys when output pauses. The prime search takes a time slice in the middle of the line.
  board.send(`nest\rwrite a ${'x'.repeat(80)}\r${'cat a >> b\r'.repeat(3)}run\rcat b\r`, seen(/x{130}/))
  board.send('\x1a', seen(/Detached\./))
  assert.doesNotMatch(board.text(), /x{240}/)
  assert.match(board.text(), /x{130}/)
  board.send('bg 3\rnest 3\r', seen(/^\| x{240}\n\| blood> /m))
  assert.match(board.text(), /^\| x{240}\n\| blood> /m)
})
