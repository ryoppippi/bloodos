import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { bootRecord, demoCommands } from '../web/boot.mjs'
import { createMachine } from '../web/vm.mjs'

const reference = process.argv[2]
const { createMachine: baseline } = await import(pathToFileURL(join(reference, 'web/vm.mjs')))
const read = name => readFileSync(join('build', name))
const machines = [
  { name: 'Blood', create: createMachine, wasm: read('machine.wasm') },
  { name: 'Rust', create: baseline, wasm: readFileSync(join(reference, 'machine.wasm')) },
]
const demo = { program: 'mandelbrot', commands: demoCommands() + '\rhalt\r' }

function boot({ create, wasm }, { image = 'kernel', program, input, commands = '' }) {
  const serial = []
  const record = image === 'kernel' ? bootRecord({
    program: program ? read(program + '.elf') : undefined,
    input, batch: !!input, live: !input,
  }) : undefined
  const cpu = create(wasm, read(image + '.elf'), byte => serial.push(byte), record)
  for (const byte of Buffer.from(commands)) assert.equal(cpu.rx(byte), 1)
  return { cpu, serial }
}

let observations = 0
let ramBytes = 0
for (const [name, options] of Object.entries({
  boot: { commands: 'run\rrun\rps\ripc 42\rfault\rmem\rkill 3\rkill 4\rhalt\r' },
  demo,
  filter: { program: 'upper', input: Uint8Array.from({ length: 1024 }, (_, i) => i & 255) },
  faults: { image: 'exceptions' },
  pages: { program: 'pages', commands: 'app\rapp\rmem\rhalt\r' },
  http: { program: 'http', input: Buffer.from('GET /health HTTP/1.0\r\n\r\n') },
})) {
  const boards = machines.map(machine => boot(machine, options))
  const [current, old] = boards
  let seed = 1
  let status = 0
  for (let round = 0; round < 500000 && status === 0; round++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    const budget = round < 6000 ? 1 : 1 + seed % 3001
    const [left, right] = boards.map(({ cpu, serial }) =>
      [cpu.step(budget), cpu.el(), cpu.pc(), cpu.instruction(), cpu.ticks(), serial.length])
    assert.deepEqual(left, right, name + ' diverged at slice ' + round)
    status = left[0]
    observations++
  }
  assert.equal(status, 2, name + ' did not power off')
  assert.deepEqual(current.serial, old.serial)
  const ram = Buffer.from(old.cpu.memory.buffer, old.cpu.ram_ptr(), 32 << 20)
  if (!ram.equals(current.cpu.ram)) {
    assert.fail(name + ' diverged at RAM offset ' + ram.findIndex((byte, i) => byte !== current.cpu.ram[i]))
  }
  ramBytes += ram.length
  console.log(name, 'matched', current.serial.length, 'UART bytes and all guest memory')
}
console.log(observations, 'observations and', ramBytes, 'RAM bytes matched')

const durations = machines.map(() => [])
for (let round = 0; round < 14; round++) {
  for (const index of round % 2 ? [1, 0] : [0, 1]) {
    const { cpu } = boot(machines[index], demo)
    const start = performance.now()
    let status = 0
    for (let i = 0; i < 50 && status === 0; i++) status = cpu.step(100000)
    const elapsed = performance.now() - start
    assert.equal(status, 2)
    if (round >= 3) durations[index].push(elapsed)
  }
}
for (const [i, machine] of machines.entries()) {
  const ms = durations[i].sort((a, b) => a - b).map(n => n.toFixed(2))
  console.log(machine.name, machine.wasm.length, 'bytes, median', ms[5], 'ms, range', ms[0], 'to', ms.at(-1), 'ms')
}
