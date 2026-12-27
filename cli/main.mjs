import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { bootRecord } from '../web/boot.mjs'
import { runApp, withBoot } from './board.mjs'
import { programFrom } from './build.mjs'
import { createHttpBridge } from './http.mjs'

const usage = `BloodOS • one ARM64 guest, two machines

  bloodos                         boot an empty QEMU guest
  bloodos shell [app]             attach an app, then type app at the prompt
  bloodos serve [app] [--port N]  serve requests on 127.0.0.1 via fresh Wasm guests
  bloodos build file.blood -o FILE.elf
  bloodos run [--wasm] app        compile if needed, run and return its exit code

An app is a .blood source or a static BloodOS .elf. Pipe up to 4096 bytes
into run. Input from a terminal is empty. Type halt to leave the shell.`

async function standardInput() {
  if (process.stdin.isTTY) return Buffer.alloc(0)
  let size = 0
  const chunks = []
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > 4096) throw new Error('Standard input exceeds 4096 bytes')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function terminal(text) {
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '?')
}

async function shell(program) {
  await withBoot(bootRecord({ program }), (script, args, cwd) => new Promise((resolve, reject) => {
    const child = spawn('sh', [script, ...args], { cwd, stdio: 'inherit' })
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve() : reject(new Error('QEMU stopped unexpectedly')))
  }))
}

async function listen(server, value) {
  const port = value ?? '0'
  if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) throw new Error('Invalid port')
  server.listen(Number(port), '127.0.0.1')
  await once(server, 'listening')
  console.log('http://127.0.0.1:' + server.address().port + '/')
  console.error('Press Ctrl+C to stop.')
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      output: { type: 'string', short: 'o' },
      wasm: { type: 'boolean' },
      port: { type: 'string' },
    },
  })
  if (values.help || positionals[0] === 'help') return console.log(usage)
  const [command = 'shell', file] = positionals
  if (positionals.length > 2 || (values.wasm && command !== 'run') ||
      (values.port !== undefined && command !== 'serve') ||
      (values.output !== undefined && command !== 'build')) throw new Error(usage)
  if (command === 'shell') return shell(file ? await programFrom(file) : undefined)
  if (command === 'build') {
    if (!file?.endsWith('.blood') || !values.output) throw new Error(usage)
    writeFileSync(values.output, await programFrom(file), { flag: 'wx', mode: 0o600 })
    return
  }
  if (command === 'serve') {
    const program = await programFrom(file ?? join(import.meta.dirname, '../build/http.elf'))
    return listen(createHttpBridge(async input => {
      const result = await runApp(program, input, true)
      if (result.status !== 0) throw new Error('Guest HTTP application failed')
      return result.output
    }), values.port)
  }
  if (command !== 'run') throw new Error(usage)
  const input = await standardInput()
  const { status, output } = await runApp(await programFrom(file), input, values.wasm)
  process.stdout.write(process.stdout.isTTY ? terminal(output.toString()) : output)
  process.exitCode = status
}

main().catch(error => {
  console.error('bloodos: ' + terminal(error.message))
  process.exitCode = 1
})
