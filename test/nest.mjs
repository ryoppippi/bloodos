import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import qemu from '../cli/qemu.json' with { type: 'json' }
import { createMachine } from '../web/vm.mjs'

const image = 'build/kernel.elf'

function boards(keys) {
  const input = Buffer.from(keys)
  const native = spawnSync(qemu[0], [...qemu.slice(1), image], { input, timeout: 30000 })
  if (native.error) throw native.error
  assert.equal(native.status, 0, native.stderr.toString())
  const bytes = []
  const cpu = createMachine(readFileSync('build/machine.wasm'), readFileSync(image), b => bytes.push(b))
  for (const b of input) assert.equal(cpu.rx(b), 1)
  let status = 0
  for (let n = 0; n < 2500 && !status; n++) status = cpu.step(100000)
  const serial = Buffer.from(bytes).toString()
  assert.equal(status, 2, serial.slice(-300))
  assert.equal(serial, native.stdout.toString())
  assert.ok(serial.endsWith('\nblood> halt\nPASS\n'))
  return serial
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
  const out = boards('write flag OUTER\rnest\rwrite flag BORN\rwrite flag \x1a' +
    'fork 1\rfork 3\rfork 4\rnest\rnest 3\rRED\rcat flag\r\x1anest 4\rBLUE\rcat flag\r\x1a' +
    'nest 3\rcat flag\rhalt\rnest 4\rcat flag\rhalt\rcat flag\rmem\rhalt\r')
  assert.match(out, /No such suspended board/)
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
