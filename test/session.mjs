import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import board from '../cli/qemu.json' with { type: 'json' }
import { bootRecord } from '../web/boot.mjs'
import { createMachine } from '../web/vm.mjs'

const kernel = readFileSync('build/kernel.elf')
const wasm = readFileSync('build/machine.wasm')

export function session(record, commands = '', { ending = /\nPASS\n$/, timeout = 8000, slices = 300, onTrace, check } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bloodos-test-'))
  try {
    writeFileSync(join(dir, 'boot.bin'), record)
    const tracing = onTrace ? ['-d', 'int', '-D', 'irq.log'] : []
    const qemu = spawnSync(board[0], [...board.slice(1), resolve('build/kernel.elf'), '-device',
      'loader,file=boot.bin,force-raw=on,addr=0x41000000', ...tracing], { cwd: dir, input: commands, timeout })
    if (qemu.error) throw qemu.error
    assert.equal(qemu.status, 0, qemu.stderr.toString())
    if (onTrace) onTrace(readFileSync(join(dir, 'irq.log'), 'utf8'))
    const out = []
    const cpu = createMachine(wasm, kernel, b => out.push(b), record)
    for (const byte of Buffer.from(commands)) assert.equal(cpu.rx(byte), 1)
    let status = 0
    for (let n = 0; n < slices && status === 0; n++) status = cpu.step(100000)
    const serial = Buffer.from(out)
    assert.equal(status, 2, 'EL' + cpu.el() + ' PC=' + cpu.pc().toString(16) + '\n' + serial.toString().slice(-260))
    // The two boards take different time slices. A caller can inspect each run when that is observable.
    if (check) for (const run of [qemu.stdout, serial]) check(run.toString())
    else assert.deepEqual(serial, qemu.stdout)
    assert.match(serial.toString(), ending)
    return serial
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function wasmBoard() {
  let text = ''
  const cpu = createMachine(wasm, kernel, b => { text += String.fromCharCode(b) }, bootRecord())
  return {
    text: () => text,
    ram: cpu.ram,
    // Status 1 means that nothing is left to schedule, including a background board.
    send(keys, until = () => false) {
      for (const byte of Buffer.from(keys)) assert.equal(cpu.rx(byte), 1)
      let status = 0
      for (let n = 0; n < 50000 && status === 0 && !until(); n++) status = cpu.step(10000)
      return status
    },
  }
}
