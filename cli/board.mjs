import { once } from 'node:events'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootRecord, demoCommands, serialReader } from '../web/boot.mjs'
import { createMachine } from '../web/vm.mjs'

const root = join(import.meta.dirname, '..')
const kernel = join(root, 'build/kernel.elf')

export async function withBoot(record, launch) {
  const dir = mkdtempSync(join(tmpdir(), 'bloodos-'))
  try {
    writeFileSync(join(dir, 'boot.bin'), record, { mode: 0o600 })
    // Use a fixed relative name. Commas in a host path delimit QEMU options.
    return await launch(join(root, 'qemu.sh'), [kernel, '-device',
      'loader,file=boot.bin,force-raw=on,addr=0x41000000'], dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function runShell(options) {
  return withBoot(bootRecord(options), async (script, args, cwd) => {
    let data
    let tail = ''
    let output = []
    const reader = serialReader(byte => output.push(byte), (tag, bytes) => {
      if (tag !== 'F' || !options.save || data || bytes.length < 9) {
        throw new Error('Unexpected snapshot response')
      }
      data = bytes
    })
    const child = spawn('sh', [script, ...args], { cwd, stdio: ['inherit', 'pipe', 'inherit'] })
    async function forward() {
      for await (const chunk of child.stdout) {
        for (const byte of chunk) reader.push(byte)
        if (output.length === 0) continue
        const bytes = Buffer.from(output)
        output = []
        tail = (tail + bytes.toString('latin1')).slice(-6)
        if (!process.stdout.write(bytes)) await once(process.stdout, 'drain')
      }
      reader.end()
    }
    try {
      const [[code]] = await Promise.all([once(child, 'close'), forward()])
      if (code !== 0 || tail !== '\nPASS\n' || (options.save && !data)) {
        throw new Error('Guest did not shut down cleanly')
      }
      return data
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }
  })
}

function qemu(script, args, cwd, input = '') {
  const child = spawnSync('sh', [script, ...args], { cwd, input, timeout: 15000, maxBuffer: 32768 })
  if (child.error) throw child.error
  if (child.status !== 0) throw new Error(child.stderr.toString().trim() || 'QEMU stopped unexpectedly')
  return child.stdout
}

function emulate(record, keys = []) {
  const data = []
  const cpu = createMachine(readFileSync(join(root, 'build/machine.wasm')), readFileSync(kernel), byte => {
    if (data.length >= 32768) throw new Error('Guest result too large')
    data.push(byte)
  }, record)
  for (const byte of keys) {
    if (cpu.rx(byte) !== 1) throw new Error('Input exceeds the virtual UART capacity')
  }
  for (let i = 0; i < 300; i++) {
    const status = cpu.step(100000)
    if (status === 2) return Buffer.from(data)
    if (status !== 0) throw new Error('Guest stopped at 0x' + (cpu.pc() >>> 0).toString(16))
  }
  throw new Error('Virtual CPU instruction limit reached')
}

export async function runApp(program, input, wasm) {
  const record = bootRecord({ program, input, batch: true })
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
    const messages = ['Invalid application ELF', 'Insufficient memory or task slots',
      'Application time limit reached', 'Application fault', 'Output exceeds 4096 bytes', 'No application loaded']
    throw new Error(messages[status - 256] ?? 'Guest error ' + status)
  }
  return { status, output: result.subarray(2) }
}

export async function demo() {
  const program = readFileSync(join(root, 'build/mandelbrot.elf'))
  const record = bootRecord({ program })
  const keys = Buffer.from(demoCommands() + '\rhalt\r')
  const reference = await withBoot(record, (script, args, cwd) => qemu(script, args, cwd, keys))
  const output = emulate(record, keys)
  if (!output.equals(reference)) throw new Error('The two serial transcripts differ')
  const log = output.toString('ascii')
  if (!log.endsWith('\nPASS\n') || !log.includes('@'.repeat(40)) || !log.includes('\nBLOOD ON ARM64\n') ||
      !log.includes('stopped. Kernel read denied.') || !log.includes('\n50/64 pages free')) {
    throw new Error('The demo did not finish all guest checks')
  }
  return output
}
