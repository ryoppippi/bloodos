import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { join } from 'node:path'
import { isatty } from 'node:tty'
import { bootRecord, demoCommands, serialReader, witnessKeys, witnessResult } from '../web/boot.mjs'
import { createMachine, runToHalt } from '../web/vm.mjs'
import qemuCommand from './qemu.json' with { type: 'json' }
import { withWorkspace } from './workspace.mjs'

const root = join(import.meta.dirname, '..')
const kernel = join(root, 'build/kernel.elf')

function withBoot(record, launch, image = kernel) {
  return withWorkspace('bloodos-', (dir, start) => {
    writeFileSync(join(dir, 'boot.bin'), record, { mode: 0o600 })
    // Use a fixed relative name. Commas in a host path delimit QEMU options.
    const args = [...qemuCommand, image, '-device',
      'loader,file=boot.bin,force-raw=on,addr=0x41000000']
    return launch(options => start(args, options))
  })
}

// Ctrl+D only closes the foreground shell. Clear any draft at each of the two levels.
const eof = Buffer.of(21, 4, 21, 4)

export async function runShell(options, wasm, initial) {
  let data
  let tail = ''
  let output = []
  const reader = serialReader(byte => output.push(byte), (tag, bytes) => {
    if (tag !== 'F' || !options.save || data || bytes.length < 9) {
      throw new Error('Unexpected snapshot response')
    }
    data = bytes
  })
  async function flush() {
    if (output.length === 0) return
    const bytes = Buffer.from(output)
    output = []
    tail = (tail + bytes.toString('latin1')).slice(-6)
    if (!process.stdout.write(bytes)) await once(process.stdout, 'drain')
  }
  const record = bootRecord(options)
  if (wasm) await interactiveMachine(record, reader.push, flush, initial)
  else await withBoot(record, start => interactiveQemu(start, reader.push, flush, initial))
  reader.end()
  if (tail !== '\nPASS\n' || (options.save && !data)) throw new Error('Guest did not shut down cleanly')
  return data
}

function restoreInput(stdin, raw) {
  try {
    if (stdin.isTTY) stdin.setRawMode(raw)
  } catch (cause) {
    // Linux can report EIO if the PTY disappears during restoration, after a clean save frame.
    if (cause.code !== 'EIO' || isatty(stdin.fd)) throw cause
  } finally {
    // A pending terminal read can outlive both a paused stream and a completed guest.
    stdin.destroy()
  }
}

async function interactiveQemu(start, write, flush, initial) {
  const { stdin } = process
  const raw = stdin.isRaw
  const { child, stop } = start({
    stdio: [stdin.isTTY && !initial ? 'inherit' : 'pipe', 'pipe', 'inherit'],
  })
  let failure
  const fail = error => {
    if (failure) return
    failure = error
    stop()
  }
  const finish = () => child.stdin.end(eof)
  async function forward() {
    for await (const chunk of child.stdout) {
      for (const byte of chunk) write(byte)
      await flush()
    }
  }
  if (child.stdin) {
    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE') fail(error)
    })
    if (initial) child.stdin.write(initial)
  }
  try {
    if (child.stdin) {
      stdin.on('error', fail)
      if (stdin.isTTY) stdin.setRawMode(true)
      stdin.once('end', finish)
      stdin.pipe(child.stdin, { end: false })
    }
    const [[code]] = await Promise.all([once(child, 'close'), forward()])
    if (failure) throw failure
    if (code !== 0) throw new Error('QEMU stopped unexpectedly')
  } finally {
    if (child.stdin) {
      stdin.off('end', finish).off('error', fail)
      stdin.unpipe(child.stdin)
      if (stdin.isTTY) restoreInput(stdin, raw)
      else stdin.pause()
    }
  }
}

function machine(record, write) {
  return createMachine(readFileSync(join(root, 'build/machine.wasm')), readFileSync(kernel), write, record)
}

async function interactiveMachine(record, write, flush, initial) {
  const cpu = machine(record, write)
  const { stdin } = process
  const raw = stdin.isRaw
  let chunk = initial
  let offset = 0
  let closed = false
  let idle = false
  let error
  let wake
  const signal = () => wake?.()
  const fail = cause => { error = cause; signal() }
  if (stdin.isTTY) stdin.setRawMode(true)
  stdin.on('readable', signal).on('end', signal).on('error', fail)
  try {
    for (;;) {
      if (!chunk) {
        chunk = stdin.read()
        offset = 0
        if (!chunk && stdin.readableEnded && !closed) {
          closed = true
          chunk = eof
        }
      }
      if (error) throw error
      // A terminal with no read-ahead needs an empty read before it can wake the guest.
      if (idle && !chunk) {
        if (closed) throw new Error('Guest requested input after EOF')
        await new Promise(resolve => { wake = resolve })
        wake = undefined
        continue
      }
      if (chunk) {
        while (offset < chunk.length && cpu.rx(chunk[offset]) === 1) offset++
        if (offset === chunk.length) chunk = null
      }
      const status = cpu.step(50000)
      await flush()
      if (status === 2) return
      if (status > 2) throw new Error('Guest stopped at 0x' + (cpu.pc() >>> 0).toString(16))
      idle = status === 1
      if (!idle || chunk) await setImmediate()
    }
  } finally {
    stdin.off('readable', signal).off('end', signal).off('error', fail)
    restoreInput(stdin, raw)
  }
}

async function qemu(start, input = '') {
  const { child, stop } = start()
  let failure
  function collect(stream) {
    const chunks = []
    let size = 0
    stream.on('data', chunk => {
      if (failure) return
      size += chunk.length
      if (size > 32768) {
        failure = new Error('Guest result too large')
        stop()
      } else chunks.push(chunk)
    })
    return () => Buffer.concat(chunks)
  }
  const output = collect(child.stdout)
  const errors = collect(child.stderr)
  child.stdin.on('error', error => { if (error.code !== 'EPIPE') { failure = error; stop() } })
  child.stdin.end(input)
  const timer = setTimeout(() => { failure = new Error('QEMU time limit reached'); stop() }, 15000)
  try {
    const [code] = await once(child, 'close')
    if (failure) throw failure
    if (code !== 0) throw new Error(errors().toString().trim() || 'QEMU stopped unexpectedly')
    return output()
  } finally {
    clearTimeout(timer)
  }
}

function emulate(record, keys = [], image = kernel) {
  const wasm = readFileSync(join(root, 'build/machine.wasm'))
  return Buffer.from(runToHalt(wasm, readFileSync(image), record, keys))
}

export async function runApp(program, input, wasm, allow) {
  const record = bootRecord({ program, input, batch: true, allow })
  const bytes = wasm ? emulate(record) : await withBoot(record, qemu)
  let result
  const frames = serialReader(() => {}, (tag, payload) => {
    if (tag !== 'R' || result || payload.length < 2 || payload.length > 4098) {
      throw new Error('Unexpected guest response')
    }
    result = Buffer.from(payload)
  })
  for (const byte of bytes) frames.push(byte)
  frames.end()
  if (!result || bytes.subarray(-6).toString() !== '\nPASS\n') throw new Error('Guest did not shut down cleanly')
  const status = result.readUInt16BE()
  if (status > 255) {
    const messages = {
      256: 'Invalid application ELF', 257: 'Insufficient memory or task slots',
      258: 'Application time limit reached', 259: 'Application fault',
      260: 'Output exceeds 4096 bytes', 261: 'No application loaded',
      267: 'Input denied', 268: 'Output denied', 269: 'Clock denied', 270: 'Schedule denied',
    }
    throw new Error(messages[status] ?? 'Guest error ' + status)
  }
  return { status, output: result.subarray(2) }
}

export async function demo() {
  const program = readFileSync(join(root, 'build/mandelbrot.elf'))
  const record = bootRecord({ program })
  const keys = Buffer.from(demoCommands() + '\rhalt\r')
  const reference = await withBoot(record, start => qemu(start, keys))
  const output = emulate(record, keys)
  if (!output.equals(reference)) throw new Error('The two serial transcripts differ')
  const log = output.toString('ascii')
  if (!log.endsWith('\nPASS\n') || !log.includes('@'.repeat(40)) || !log.includes('\nBLOOD ON ARM64\n') ||
      !log.includes('stopped. Kernel read denied.') || !log.includes('\n50/64 pages free')) {
    throw new Error('The demo did not finish all guest checks')
  }
  return output
}

export async function witness(existing) {
  const keys = witnessKeys(existing)
  const record = bootRecord()
  async function replay(image) {
    const qemuLog = await withBoot(record, start => qemu(start, keys), image)
    const wasmLog = emulate(record, keys, image)
    if (!wasmLog.equals(qemuLog)) throw new Error('QEMU and Wasm disagree during the replay')
    return wasmLog
  }
  const normal = await replay(kernel)
  const changed = await replay(join(root, 'build/append-bug.elf'))
  return { normal, changed, ...witnessResult(normal, changed, existing) }
}
