import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bootRecord } from '../web/boot.mjs'
import { createMachine } from '../web/vm.mjs'
import { session } from './session.mjs'

const nested = { ending: /\nblood> halt\nPASS\n$/, timeout: 60000, slices: 5000 }
const slicesOf = (text, pid) => Array.from(text.matchAll(new RegExp(`^${pid}    board   \\w+ +(\\d+)`, 'gm')), m => Number(m[1]))
const wait = 'ipc 1\r'.repeat(12)

test('a background board finishes its command and the output waits for the next attach', () => {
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
  const keys = 'write f OUTER\rnest\rrun\r\x1abg 3\rfork 3\rps\r' + wait + 'ps\r' +
    'nest 3\rkill 3\rwrite f RED\r\x1anest 4\rps\rkill 3\rwrite f BLUE\r\x1a' +
    'nest 3\rps\rcat f\rhalt\rnest 4\rcat f\rhalt\rcat f\rmem\rhalt\r'
  session(bootRecord(), keys, { ...nested, check(text) {
    assert.match(text, /Forked board 3 as PID 4\./)
    for (const pid of [3, 4]) {
      const [first, last] = slicesOf(text, pid)
      assert.ok(last > first, `PID ${pid}: ${first} to ${last} slices`)
    }
    assert.equal(text.match(/^\| Stopped PID 3$/gm)?.length, 2)
    assert.equal(text.match(/^\| 3    primes /gm)?.length, 1)
    assert.deepEqual(text.match(/^(?:\| )?(?:RED|BLUE|OUTER)$/gm), ['| RED', '| BLUE', 'OUTER'])
    assert.match(text, /50\/64 pages free/)
  } })
})

test('nest shows how a background board ended, whether or not it has finished yet', () => {
  const keys = 'nest\recho bye\rhalt\r\x1abg 3\r' + wait + 'nest 3\rnest 3\rmem\rhalt\r'
  session(bootRecord(), keys, { ...nested, check(text) {
    assert.equal(text.match(/^\| PASS\nBoard powered off\.$/gm)?.length, 1)
    assert.equal(text.match(/^No such board\. Try ps\.$/gm)?.length, 1)
    assert.match(text, /50\/64 pages free/)
  } })
})

test('a finished board holds its memory until someone collects it', () => {
  let text = ''
  const cpu = createMachine(readFileSync('build/machine.wasm'), readFileSync('build/kernel.elf'),
    b => { text += String.fromCharCode(b) }, bootRecord())
  const send = keys => {
    for (const byte of Buffer.from(keys)) assert.equal(cpu.rx(byte), 1)
    let status = 0
    for (let n = 0; n < 5000 && status === 0; n++) status = cpu.step(100000)
    return status
  }
  // Idle means that nothing is left to schedule, including the background board.
  assert.equal(send('nest\recho bye\rhalt\r\x1abg 3\r'), 1)
  const mark = text.length
  assert.equal(send('ps\rbg 3\rfork 3\rmem\rnest 3\rmem\rhalt\r'), 2)
  const rest = text.slice(mark)
  assert.match(rest, /^3    board   done /m)
  assert.equal(rest.match(/^No such board\. Try ps\.$/gm)?.length, 2)
  assert.match(rest, /43\/64 pages free[^]*\| PASS\nBoard powered off\.\nblood> mem\n50\/64 pages free/)
})
