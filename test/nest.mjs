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
