import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const cli = resolve('cli/main.mjs')
const commandTimeout = 60000
function invoke(args, input = '', cwd = process.cwd(), code = 0) {
  const run = spawnSync(process.execPath, [cli, ...args], { cwd, input, timeout: commandTimeout })
  assert.ifError(run.error)
  assert.equal(run.status, code, run.stderr.toString())
  return run
}

test('the launcher accepts piped bytes on QEMU and Wasm', () => {
  for (const opt of [[], ['--wasm']]) {
    const { stdout, stderr } = invoke(['run', ...opt, 'build/upper.elf'], 'hello\0blood\n')
    assert.equal(stderr.length, 0)
    assert.equal(stdout.toString(), 'HELLO\0BLOOD\n')
  }
})

test('preparation follows the parsed command with options in either order', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bloodos-prepare-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const builder = join(dir, 'builder')
  const stub = [
    '#!' + process.execPath,
    "console.error(...process.argv.slice(2))",
    'process.exitCode = 1',
  ]
  writeFileSync(builder, stub.join('\n'), { mode: 0o700 })
  for (const name of ['serve', 'lab']) {
    for (const args of [[name, '--port', '0'], ['--port', '0', name], ['--port=0', name]]) {
      const result = spawnSync(process.execPath, [cli, ...args], {
        cwd: dir, env: { ...process.env, BLOODOS_BUILDER: builder }, encoding: 'utf8', timeout: commandTimeout,
      })
      assert.ifError(result.error)
      assert.equal(result.status, 1)
      assert.equal(result.stderr.split('\n')[0], 'prepare ' + name)
    }
  }
})

test('the SDK builds outside a checkout, rejects accidental replacement and propagates guest status', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'blood os, '))
  try {
    const source = 'pub fn app() -> u8 needs { Syscall } { let _ = print("guest\\n"); 37 }\n'
    writeFileSync(join(tmp, 'test app.blood'), source)
    writeFileSync(join(tmp, 'package.blood'), 'not the SDK manifest')
    invoke(['build', 'test app.blood', '-o', 'test app.elf'], '', tmp)
    assert.equal(invoke(['run', 'test app.elf'], '', tmp, 37).stdout.toString(), 'guest\n')
    assert.match(invoke(['build', 'test app.blood', '-o', 'test app.blood'], '', tmp, 1).stderr.toString(), /exists/)
    assert.equal(readFileSync(join(tmp, 'test app.blood'), 'utf8'), source)
    assert.equal(invoke(['run', '--wasm', 'test app.blood'], '', tmp, 37).stdout.toString(), 'guest\n')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('invalid input fails before boot and malformed apps are rejected in the guest', () => {
  const fail = (args, input) => invoke(args, input, process.cwd(), 1).stderr.toString()
  assert.match(fail(['run', 'build/upper.elf'], Buffer.alloc(4097)), /4096/)
  const tmp = mkdtempSync(join(tmpdir(), 'bloodos-invalid-'))
  try {
    const invalid = join(tmp, 'app.elf')
    const image = readFileSync('build/hello.elf')
    image.writeBigUInt64LE(0x40080000n, 24)
    writeFileSync(invalid, image)
    assert.match(fail(['run', invalid]), /Invalid application ELF/)
    writeFileSync(invalid, Buffer.alloc(131073))
    assert.match(fail(['run', invalid]), /131072 bytes/)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  assert.match(fail(['run', 'build/kernel.elf', '--unknown']), /unknown/i)
  assert.match(fail(['run', 'README.md']), /\.blood/)
})

test('shell snapshots travel between boots without replacing a host file', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'bloodos-snapshot-'))
  try {
    const save = ['shell', '--save', 'state.bfs']
    const first = invoke(save, 'write memo hello\rhalt\r', tmp)
    assert.doesNotMatch(first.stdout.toString(), /\x1e/)
    const path = join(tmp, 'state.bfs')
    const before = readFileSync(path)
    assert.equal(before.toString('ascii', 0, 4), 'BFS1')
    const restore = ['shell', '--restore', 'state.bfs']
    assert.match(invoke(restore, 'cat memo\rhalt\r', tmp).stdout.toString(), /cat memo\nhello\n/)
    assert.match(invoke(save, 'halt\r', tmp, 1).stderr.toString(), /exists/)
    assert.deepEqual(readFileSync(path), before)
    before[8] ^= 1
    writeFileSync(path, before)
    const failed = invoke([...restore, '--save', 'bad.bfs'], 'halt\r', tmp, 1)
    assert.match(failed.stdout.toString(), /Invalid snapshot\./)
    assert.equal(existsSync(join(tmp, 'bad.bfs')), false)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('the two boards reproduce the model counterexample and its boundary case', () => {
  const failed = invoke(['witness']).stdout.toString()
  assert.match(failed, /Kernel · 1 B after append[\s\S]*cat a\nx\nblood> halt/)
  assert.match(failed, /Changed kernel · 0 B after append[\s\S]*cat a\nblood> halt/)
  assert.equal(failed.split('Limit is 512 bytes per file.').length, 3)
  assert.match(failed, /First different UART byte [1-9]\d+/)
  const full = invoke(['witness', 'empty']).stdout.toString()
  assert.equal(full.split('a  512 B\nb  512 B').length, 3)
  assert.match(full, /All UART bytes match/)
  assert.doesNotMatch(full, /Limit is/)
  invoke(['witness', 'build/kernel.elf'], '', process.cwd(), 1)
})

test('twins leaves two independent operating systems at the prompt', () => {
  const input = 'twins\rnest 3\rcat world\r\x1akill 3\rps\rfork 4\rps\rkill 5\rnest 4\rcat world\rhalt\rmem\rhalt\r'
  for (const mode of [[], ['--wasm']]) {
    const { stdout, stderr } = invoke(['twins', ...mode], input)
    assert.equal(stderr.length, 0)
    const log = stdout.toString()
    assert.match(log, /\| blood> write world \nForked board 3 as PID 4\./)
    assert.deepEqual(log.match(/\d\/9 shared/g), ['7/9 shared', '7/9 shared', '0/9 shared', '9/9 shared', '9/9 shared'])
    assert.match(log, /A board is already suspended/)
    assert.deepEqual(log.match(/^\| (RED|BLUE)$/gm), ['| RED', '| BLUE', '| RED', '| BLUE'])
    assert.match(log, /^Stopped PID 3$/m)
    assert.match(log, /Board powered off\.\nblood> mem\n50\/64 pages free/)
    assert.ok(log.endsWith('\nblood> halt\nPASS\n'))
  }
  invoke(['twins', 'build/hello.elf'], '', process.cwd(), 1)
})

test('the packaged demo checks the two boards against the same real session', () => {
  const { stdout, stderr } = invoke(['demo'])
  const log = stdout.toString()
  assert.match(log, /Timer IRQ 30: ABABAB/)
  assert.match(log, /@{40}/)
  assert.match(log, /BLOOD ON ARM64\n/)
  assert.match(log, /stopped\. Kernel read denied\./)
  assert.match(log, /\n50\/64 pages free/)
  assert.match(log, /\nPASS\n$/)
  assert.match(stderr.toString(), new RegExp('QEMU and Wasm matched all ' + stdout.length + ' UART bytes'))
})

test('Wasm and QEMU handle multiple UART buffers, clean EOF and cancelled partial commands', () => {
  const input = 'echo abc\x7fd\necho cancelled\x03' + 'echo input\n'.repeat(110) + 'write drop partial'
  const run = mode => invoke(['shell', ...mode], input).stdout
  const output = run(['--wasm'])
  assert.deepEqual(run([]), output)
  assert.match(output.toString(), /\nabd\nblood> echo cancelled\^C\n/)
  assert.equal(output.toString().match(/\ninput\n/g).length, 110)
  assert.match(output.toString(), /\nPASS\n$/)
})

test('a closed pipe clears an inner draft and shuts down both consoles', () => {
  const input = 'nest\recho dropped'
  for (const mode of [[], ['--wasm']]) {
    const log = invoke(['shell', ...mode], input).stdout.toString()
    assert.doesNotMatch(log, /^\| dropped$/m)
    assert.match(log, /\| PASS\nBoard powered off\.\nblood> \nPASS\n$/)
  }
})

// Node terminals read on demand. A normal pipe can hide a missing request for the next key.
const noPrefetch = "import { setDefaultHighWaterMark } from 'node:stream'; setDefaultHighWaterMark(false, 0)"
for (const [board, args] of [
  ['QEMU', [cli, 'shell']],
  ['Wasm', [cli, 'shell', '--wasm']],
  ['Wasm (no read-ahead)', ['--import', 'data:text/javascript,' + encodeURIComponent(noPrefetch), cli, 'shell', '--wasm']],
]) {
  test(board + ' reads successive commands and returns with the host input still open', async () => {
    const child = spawn(process.execPath, args)
    const commands = ['echo done\r', '\x04']
    let output = ''
    child.stdout.on('data', bytes => {
      output += bytes
      if (output.endsWith('blood> ') && commands.length) child.stdin.write(commands.shift())
    })
    try {
      const closed = once(child, 'close', { signal: AbortSignal.timeout(commandTimeout) })
      assert.deepEqual(await closed, [0, null])
      assert.match(output, /\ndone\nblood> \nPASS\n$/)
    } finally {
      child.stdin.end()
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }
  })
}

test('a failed terminal read stops twins and restores the terminal on both boards', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bloodos-read-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'qemu-system-aarch64'), '#!' + process.execPath + '\nprocess.stdin.resume()\n', { mode: 0o700 })
  const terminal = `
    process.stdin.isTTY = true
    process.stdin.setRawMode = enabled => {
      if (!enabled) return console.error('restored')
      queueMicrotask(() => process.stdin.emit('error', Object.assign(new Error('lost terminal'), { code: 'EIO' })))
    }
  `
  for (const mode of [[], ['--wasm']]) {
    const args = ['--import', 'data:text/javascript,' + encodeURIComponent(terminal), cli, 'twins', ...mode]
    const run = spawnSync(process.execPath, args, {
      input: '', env: { ...process.env, TMPDIR: dir, PATH: dir + ':' + process.env.PATH }, timeout: commandTimeout,
    })
    assert.ifError(run.error)
    assert.equal(run.status, 1)
    assert.match(run.stderr.toString(), /restored\nbloodos: lost terminal\n$/)
    // The compiler may leave its own directory here when it checks the build.
    assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('bloodos-')), [])
  }
})

test('a clean save survives a disconnect during terminal restoration', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bloodos-tty-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const [connected, code, status] of [[false, 'EIO', 0], [true, 'EIO', 1], [false, 'EINVAL', 1]]) {
    const file = join(dir, String(connected) + code + '.bfs')
    const terminal = `
      import tty from 'node:tty'
      import { syncBuiltinESMExports } from 'node:module'
      let live = true
      tty.isatty = () => live
      syncBuiltinESMExports()
      process.stdin.isTTY = true
      process.stdin.setRawMode = enabled => {
        if (enabled) return
        live = ${connected}
        const code = '${code}'
        process.stdin.emit('error', Object.assign(new Error(code), { code }))
      }
    `
    const args = ['--import', 'data:text/javascript,' + encodeURIComponent(terminal), cli, 'shell', '--wasm', '--save', file]
    const run = spawnSync(process.execPath, args, { input: 'write memo kept\rhalt\r', timeout: commandTimeout })
    assert.ifError(run.error)
    assert.match(run.stdout.toString(), /\nPASS\n$/)
    assert.equal(run.status, status, run.stderr.toString())
    if (status === 0) {
      const restored = invoke(['shell', '--wasm', '--restore', file], 'cat memo\rhalt\r')
      assert.match(restored.stdout.toString(), /cat memo\nkept\n/)
    } else {
      assert.ok(run.stderr.toString().includes(code))
      assert.equal(existsSync(file), false)
    }
  }
})

test('Wasm saves files for QEMU and resumes QEMU snapshots with an attached app', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'bloodos-boards-'))
  try {
    const app = resolve('build/upper.elf')
    invoke(['shell', '--wasm', '--save', 'first.bfs'], 'write memo saved\n', tmp)
    invoke(['shell', '--restore', 'first.bfs', '--save', 'next.bfs'], 'echo again >> memo\nhalt\n', tmp)
    const { stdout } = invoke(['shell', app, '--wasm', '--restore', 'next.bfs'], 'app < memo\nhalt\n', tmp)
    assert.match(stdout.toString(), /SAVEDAGAIN/)
    assert.doesNotMatch(stdout.toString(), /\x1e/)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('the caller can withhold a service independently of the source effects', () => {
  for (const mode of [[], ['--wasm']]) {
    const run = ['run', ...mode, '--allow']
    const ok = invoke([...run, 'Output', 'build/hello.elf'])
    assert.equal(ok.stdout.toString(), 'Hello, BloodOS!\n')
    const denied = invoke([...run, 'Output', 'build/upper.elf'], 'unavailable', undefined, 1)
    assert.equal(denied.stdout.length, 0)
    assert.match(denied.stderr.toString(), /Input denied/)
    assert.equal(invoke([...run, 'Input,Output', 'build/upper.elf'], 'yes').stdout.toString(), 'YES')
    const text = invoke(['shell', ...mode, 'build/hello.elf', '--allow', 'none'], 'app\nhalt\n')
    assert.match(text.stdout.toString(), /Output denied\./)
  }
  const fail = args => invoke(args, '', undefined, 1).stderr.toString()
  assert.match(fail(['run', '--allow', 'Output,wildcard', 'build/hello.elf']), /Expected each/)
  assert.match(fail(['demo', '--allow', 'Input']), /bloodos demo/)
  assert.match(fail(['shell', '--allow', 'Input', '--allow', 'Output', 'build/upper.elf']), /once/)
})

test('each SDK service follows all 16 boot policies on both boards', t => {
  const tmp = mkdtempSync(join(tmpdir(), 'bloodos-policies-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const cases = [
    ['Input', 'if read_byte() is .Some(b) { b } else { 255 }', 65, ''],
    ['Output', 'if write_byte(66) { 23 } else { 1 }', 23, 'B'],
    ['Clock', 'let _ = uptime_ms()\n    17', 17, ''],
    ['Schedule', 'yield_now()\n    47', 47, ''],
  ]
  const services = cases.map(([name]) => name)
  for (const [name, body, code, output] of cases) {
    const elf = name + '.elf'
    writeFileSync(join(tmp, name + '.blood'), 'pub fn app() -> u8 needs { ' + name + ' } {\n    ' + body + '\n}\n')
    invoke(['build', name + '.blood', '-o', elf], '', tmp)
    for (let mask = 0; mask < 16; mask++) {
      const allowed = services.filter((_, i) => mask & (1 << i))
      const ok = allowed.includes(name)
      for (const mode of [[], ['--wasm']]) {
        const args = ['run', ...mode, '--allow', allowed.join(',') || 'none', elf]
        const { stdout, stderr } = invoke(args, 'A', tmp, ok ? code : 1)
        assert.equal(stdout.toString(), ok ? output : '', args.join(' '))
        assert.equal(stderr.toString(), ok ? '' : 'bloodos: ' + name + ' denied\n', args.join(' '))
      }
    }
  }
})

for (const [command, args] of [
  ['qemu-system-aarch64', ['shell']],
  ['blood', ['build', 'sdk/api.blood', '-o', 'hello.elf']],
]) {
  test('a missing ' + command + ' fails promptly and removes private inputs', t => {
    const tmp = mkdtempSync(join(tmpdir(), 'bloodos-missing-'))
    t.after(() => rmSync(tmp, { recursive: true, force: true }))
    const result = spawnSync(process.execPath, [cli, ...args], {
      env: { ...process.env, BLOODOS_BUILDER: undefined, PATH: tmp, TMPDIR: tmp }, input: '', timeout: commandTimeout,
    })
    assert.ifError(result.error)
    assert.equal(result.status, 1)
    assert.match(result.stderr.toString(), new RegExp('spawn ' + command + ' ENOENT'))
    assert.deepEqual(readdirSync(tmp), [])
  })
}

for (const [command, args, signal, exit] of [
  ['blood', ['build', 'test.blood', '-o', 'app.elf'], 'SIGTERM', 143],
  ['qemu-system-aarch64', ['shell'], 'SIGINT', 130],
  ['qemu-system-aarch64', ['demo'], 'SIGHUP', 129],
]) {
  test('interrupting ' + args[0] + ' stops its child and removes private inputs', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'bloodos-interrupt-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const ready = join(dir, 'ready')
    const stub = [
      '#!' + process.execPath,
      "const fs = require('node:fs')",
      "fs.writeFileSync(" + JSON.stringify(ready) + ", String(process.pid))",
      args[0] === 'shell' ? "process.stdout.write('x'.repeat(2 * 1024 * 1024))" : '',
      'setTimeout(() => process.exit(1), 10000)',
    ]
    writeFileSync(join(dir, command), stub.join('\n'), { mode: 0o700 })
    writeFileSync(join(dir, 'test.blood'), 'private source')
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: dir, env: { ...process.env, BLOODOS_BUILDER: undefined, TMPDIR: dir, PATH: dir + ':' + process.env.PATH },
    })
    try {
      const starting = AbortSignal.timeout(commandTimeout)
      while (!existsSync(ready) || !readFileSync(ready).length) {
        assert.ok(child.exitCode === null && child.signalCode === null, 'launcher exited before the worker started')
        await delay(10, undefined, { signal: starting })
      }
      const pid = Number(readFileSync(ready, 'utf8'))
      if (args[0] === 'shell' && !child.stdout.readableLength) {
        await once(child.stdout, 'readable', { signal: starting })
      }
      // Under emulation, starting the two Node processes can outlast the shutdown budget.
      const closed = once(child, 'close', { signal: AbortSignal.timeout(3000) })
      assert.ok(child.kill(signal))
      assert.deepEqual(await closed, [exit, null])
      assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('bloodos-')), [])
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
  })
}

test('file edits, overflow and fault recovery agree after hundreds of task switches', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'bloodos-long-'))
  try {
    const commands = []
    const files = new Map()
    for (let i = 0; i < 24; i++) {
      const name = 'f' + i % 8
      const text = 'Field' + i + 'AaBcD'.repeat(12)
      const append = 'app < ' + name + ' | lower | app | lower >> ' + name
      commands.push('echo ' + text + ' | app > ' + name, append, append, append,
        'ipc ' + (4294967295 - i), 'fault', 'mem')
      const line = text + '\n'
      files.set(name, line.toUpperCase() + line.toLowerCase().repeat(3))
    }
    for (const name of files.keys()) commands.push('cat ' + name)
    const input = [...commands, 'halt', ''].join('\r')
    function run(mode) {
      const path = join(tmp, mode.length ? 'wasm.bfs' : 'qemu.bfs')
      const { stdout } = invoke(['shell', ...mode, 'build/upper.elf', '--save', path], input)
      return { text: stdout.toString(), files: readFileSync(path) }
    }
    const result = run([])
    assert.deepEqual(result, run(['--wasm']))
    for (const line of ['Limit is 512 bytes per file.', 'PID 2 replied with ',
      'stopped. Kernel read denied.', '50/64 pages free']) {
      assert.equal(result.text.split(line).length - 1, 24)
    }
    for (const [name, data] of files) {
      assert.ok(result.text.includes('blood> cat ' + name + '\n' + data + 'blood> '))
      assert.ok(result.files.includes(name + data))
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
