import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { compile, programFrom, readBounded } from './build.mjs'
import { createHttpBridge } from './http.mjs'
import { createLab } from './lab.mjs'
import { handleSignals } from './workspace.mjs'

const usage = `BloodOS • one ARM64 guest, two machines

  bloodos                         boot an empty QEMU guest
  bloodos twins [--wasm]          fork a live OS in the middle of a command
  bloodos demo                    run the same session on QEMU and Wasm and compare
  bloodos witness [empty]         replay a refused append on two disposable kernels
  bloodos shell [--wasm] [app]    attach an app, then type app at the prompt
    --restore FILE.bfs            restore a saved RAM directory at boot
    --save FILE.bfs               save on a clean halt to a new file
  bloodos lab [--port N]          edit Blood in the browser with a local compiler
  bloodos serve [app] [--port N]  serve requests on 127.0.0.1 via fresh Wasm guests
  bloodos build file.blood -o FILE.elf
  bloodos run [--wasm] app        compile if needed, run and return its exit code

On run, shell or serve use --allow Input,Output,Clock,Schedule to select
app services. Omit it to grant all four, or use --allow none to refuse all.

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

async function shell(file, { restore, save, wasm, allow }, runShell) {
  if (save !== undefined && (!save || lstatSync(save, { throwIfNoEntry: false }))) {
    throw new Error('Choose a new snapshot path. The destination is empty or already exists.')
  }
  const files = restore === undefined ? undefined : readBounded(restore, 8192)
  if (files?.length === 0) throw new Error('Snapshot is empty')
  const program = file === undefined ? undefined : await programFrom(file)
  const data = await runShell({ program, files, allow, save: save !== undefined }, wasm)
  if (save !== undefined) writeFileSync(save, data, { flag: 'wx', mode: 0o600 })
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
      allow: { type: 'string', multiple: true },
      port: { type: 'string' },
      save: { type: 'string' },
      restore: { type: 'string' },
    },
  })
  if (values.help || positionals[0] === 'help') return console.log(usage)
  const [command = 'shell', file] = positionals
  if (positionals.length > 2 || (values.wasm && !['run', 'shell', 'twins'].includes(command)) ||
      (values.port !== undefined && command !== 'serve' && command !== 'lab') ||
      (command !== 'shell' && (values.save !== undefined || values.restore !== undefined)) ||
      (values.output !== undefined && command !== 'build')) throw new Error(usage)
  if (values.allow !== undefined) {
    if (!['shell', 'serve', 'run'].includes(command)) throw new Error(usage)
    if (values.allow.length !== 1) throw new Error('Specify --allow only once')
    values.allow = values.allow[0] === 'none' ? [] : values.allow[0].split(',')
  }
  if (command === 'build') {
    if (!file?.endsWith('.blood') || !values.output) throw new Error(usage)
    writeFileSync(values.output, await programFrom(file), { flag: 'wx', mode: 0o600 })
    return
  }
  if (!['run', 'shell', 'twins', 'witness', 'demo', 'lab', 'serve'].includes(command)) throw new Error(usage)
  const builder = process.env.BLOODOS_BUILDER
  if (builder) {
    execFileSync(builder, ['prepare', command], {
      cwd: join(import.meta.dirname, '..'), stdio: ['ignore', 'ignore', 'inherit'],
    })
  }
  const { demo, runApp, runShell, witness } = await import('./board.mjs')
  if (values.allow !== undefined) {
    const { serviceMask } = await import('../web/boot.mjs')
    serviceMask(values.allow)
  }
  if (command === 'witness') {
    if (file !== undefined && file !== 'empty') throw new Error(usage)
    const existing = file === undefined
    const { normal, changed, left, right, first } = await witness(existing)
    console.log('Append 512 bytes to ' + (existing ? 'a one-byte file' : 'an empty file'))
    for (const [label, log, size] of [['Kernel', normal, left], ['Changed kernel', changed, right]]) {
      console.log('\n' + label + ' · ' + size + ' B after append')
      process.stdout.write(log.subarray(log.indexOf('blood> cat b >> a')))
    }
    if (first < 0) console.log('\nBoth files fit exactly. All UART bytes match.')
    else console.log('\nFirst different UART byte ' + (first + 1) + '. Both refused the append. Only the original kept x.')
    console.error('QEMU and Wasm agreed on both runs. The file model caught the change at build time.')
    return
  }
  if (command === 'twins') {
    if (file !== undefined) throw new Error(usage)
    return runShell({}, values.wasm, Buffer.from('twins\r'))
  }
  if (command === 'demo') {
    if (file !== undefined) throw new Error(usage)
    const bytes = await demo()
    process.stdout.write(bytes)
    console.error('QEMU and Wasm matched all ' + bytes.length + ' UART bytes.')
    return
  }
  if (command === 'shell') return shell(file, values, runShell)
  if (command === 'lab') {
    if (file !== undefined) throw new Error(usage)
    const html = readFileSync(join(import.meta.dirname, '../build/bloodos.html'), 'utf8')
    return listen(createLab(html, compile), values.port)
  }
  if (command === 'serve') {
    const program = await programFrom(file ?? join(import.meta.dirname, '../build/http.elf'))
    return listen(createHttpBridge(async input => {
      const result = await runApp(program, input, true, values.allow)
      if (result.status !== 0) throw new Error('Guest HTTP application failed')
      return result.output
    }), values.port)
  }
  const input = await standardInput()
  const { status, output } = await runApp(await programFrom(file), input, values.wasm, values.allow)
  process.stdout.write(process.stdout.isTTY ? terminal(output.toString()) : output)
  process.exitCode = status
}

handleSignals()
main().catch(error => {
  console.error('bloodos: ' + terminal(error.message))
  process.exitCode = 1
})
