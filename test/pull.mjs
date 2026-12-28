import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bootRecord } from '../web/boot.mjs'
import { session, wasmBoard } from './session.mjs'

const nested = { ending: /\nblood> halt\nPASS\n$/, timeout: 60000, slices: 5000 }

test('a pipe reads files out of two other operating systems without disturbing their prompts', () => {
  const keys = 'write f outer\rnest\rwrite f red one\rwrite g \x1afork 3\rnest 4\rtwo\rwrite f blue\recho hel\x1a' +
    'cat 3:f\rcat 4:f\rcat 3:f | upper > f\rwc -c < 4:g\rcat f\rnest 3\rthree\rcat g\r\x1anest 4\rlo\rcat f\rhalt\rkill 3\r' +
    'cat f\rmem\rhalt\r'
  const text = session(bootRecord(), keys, nested).toString()
  assert.match(text, /^blood> cat 3:f\nred one\nblood> cat 4:f\nblue\nblood> cat 3:f \| upper > f\nblood> wc -c < 4:g\n3\nblood> cat f\nRED ONE\n/m)
  assert.match(text, /^\| blood> write g three\n\| Saved in RAM\.\n\| blood> cat g\n\| three\n/m)
  assert.match(text, /^\| blood> echo hello\n\| hello\n\| blood> cat f\n\| blue\n/m)
  assert.match(text, /^blood> cat f\nRED ONE\nblood> mem\n50\/64 pages free/m)
  assert.doesNotMatch(text, /[\x1e\x1f]|42465331/)
})

test('a missing file, a missing board and a finished board each explain themselves', () => {
  const keys = 'cat 3:f\rnest\rwrite f x\r\x1acat 3:nope\rcat 2:f\rcat 3:f > 3:g\rcat 3:f | cat 3:f\rkill 3\rcat 3:f\rmem\rhalt\r'
  const text = session(bootRecord(), keys, nested).toString()
  assert.equal(text.match(/^No such board\. Try ps\.$/gm)?.length, 3)
  assert.match(text, /^blood> cat 3:nope\nFile not found\.$/m)
  assert.equal(text.match(/^Invalid pipeline\. Try help\.$/gm)?.length, 2)
  assert.match(text, /50\/64 pages free/)
})

test('a board busy with its own work still answers', () => {
  const keys = 'nest\rwrite f busy\rrun\r\x1abg 3\rcat 3:f\rkill 3\rmem\rhalt\r'
  session(bootRecord(), keys, { ...nested, check(text) {
    assert.match(text, /^blood> cat 3:f\nbusy\n/m)
    assert.match(text, /50\/64 pages free/)
  } })
})

test('a board that powers off before it answers releases the shell', () => {
  const board = wasmBoard()
  board.send('nest\r', () => /\| blood> $/.test(board.text()))
  // The inner shell has already read halt when the request arrives.
  assert.equal(board.send('halt\r\x1acat 3:f\rps\rnest 3\rmem\rhalt\r'), 2)
  assert.match(board.text(), /^blood> cat 3:f\nThe board stopped before it answered\.\n/m)
  assert.match(board.text(), /^3    board   done /m)
  assert.match(board.text(), /\| PASS\nBoard powered off\.\nblood> mem\n50\/64 pages free/)
})

test('a full file arrives intact and frame bytes typed at an inner prompt do nothing', () => {
  const keys = `nest\rwrite a ${'x'.repeat(64)}\r${'cat a >> a\r'.repeat(3)}snapshot\r\x1acat 3:a | wc -c\r` +
    'nest 3\recho ok\x1e\rhalt\rmem\rhalt\r'
  session(bootRecord(), keys, { ...nested, check(text) {
    assert.match(text, /^blood> cat 3:a \| wc -c\n512$/m)
    assert.match(text, /^\| ok$/m)
    assert.doesNotMatch(text, /[\x1e\x1f]|42465331/)
    assert.match(text, /50\/64 pages free/)
  } })
})
