import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
