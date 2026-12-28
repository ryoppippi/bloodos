import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import qemu from '../cli/qemu.json' with { type: 'json' }
import { createMachine } from '../web/vm.mjs'

const wasm = readFileSync('build/machine.wasm')

function rule110(size) {
  let row = Array(size).fill(0)
  row[size - 1] = 1
  let text = ''
  for (let i = 0; i < size; i++) {
    text += row.map(cell => cell ? '#' : ' ').join('') + '\n'
    row = row.map((cell, x) => 110 >> ((row[x - 1] ?? 0) * 4 + cell * 2 + (row[x + 1] ?? 0)) & 1)
  }
  return text
}

for (const [name, expected, interrupts, input = ''] of [['hello', 'Hello from Blood!\n', 0], ['timer', 'ABABAB\n', 6],
  ['rule110', rule110(48), 0],
  ['constants', 'red  ff0000\nblue 0000ff\n', 0],
  ['echo', '>HI\n', 0, 'hi\r']]) {
  test(`the ${name} kernel prints the same bytes on QEMU and Wasm, then powers off`, () => {
    const path = `build/metal-${name}.elf`
    const [command, ...args] = qemu
    const emulated = spawnSync(command, [...args, path], { input, timeout: 10000 })
    // QEMU exits with status 0 when the timeout terminates it, so a hang shows only here.
    assert.ifError(emulated.error)
    assert.equal(emulated.status, 0, String(emulated.stderr))
    assert.equal(emulated.stdout.toString(), expected)

    const serial = []
    const cpu = createMachine(wasm, readFileSync(path), byte => serial.push(byte))
    for (const byte of Buffer.from(input)) cpu.rx(byte)
    let status = 0
    for (let i = 0; i < 100 && status === 0; i++) status = cpu.step(50000)
    assert.equal(status, 2, `status ${status} at 0x${(cpu.pc() >>> 0).toString(16)}`)
    assert.equal(cpu.ticks(), interrupts)
    assert.deepEqual(Buffer.from(serial), emulated.stdout)
  })
}
