import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const cli = resolve('cli/main.mjs')
function invoke(args, input = '', cwd = process.cwd(), code = 0) {
  const run = spawnSync(process.execPath, [cli, ...args], { cwd, input, timeout: 60000 })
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
  assert.match(fail(['run', 'build/kernel.elf']), /Invalid application ELF/)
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
