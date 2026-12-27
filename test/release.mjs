import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { Script } from 'node:vm'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'

function verify(directory) {
  const files = []
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    assert.ok(entry.isFile(), 'Unexpected link or device in the archive')
    const path = join(entry.parentPath, entry.name)
    const name = relative(directory, path)
    if (name === 'SHA256SUMS') continue
    files.push(createHash('sha256').update(readFileSync(path)).digest('hex') + '  ' + name)
  }
  const manifest = readFileSync(join(directory, 'SHA256SUMS'), 'utf8')
  const entries = manifest.trimEnd().split('\n').map(line => line.replace('  ./', '  '))
  assert.deepEqual(entries.sort(), files.sort(), 'Incomplete or invalid SHA256SUMS')
}

function checkImages(directory, release) {
  const read = name => readFileSync(join(directory, name))
  const html = read('build/bloodos.html').toString()
  assert.equal(html, readFileSync(join(release, 'bloodos.html'), 'utf8'))
  for (const file of ['LICENSE', 'web/THIRD_PARTY_NOTICES.txt']) {
    const text = read(file).toString()
    assert.ok(text.includes('MIT License') && html.includes(text), 'Missing notice from ' + file)
  }
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)]
  assert.equal(scripts.length, 2)
  for (const [, code] of scripts) new Script(code)
  const images = {
    'append-bug.elf': html.match(/var WITNESS_IMAGE = '([^']+)'/)[1],
    'kernel.elf': html.match(/var KERNEL_IMAGE = '([^']+)'/)[1],
    'frontend.wasm': html.match(/var FRONTEND_IMAGE = '([^']+)'/)[1],
    'machine.wasm': html.match(/var MACHINE_IMAGE = '([^']+)'/)[1],
  }
  const examples = JSON.parse(html.match(/var EXAMPLES = (.+);/)[1])
  for (const [name, app] of Object.entries(examples)) images[name + '.elf'] = app.elf
  const binaries = readdirSync(join(directory, 'build')).filter(name => /\.(elf|wasm)$/.test(name))
  assert.deepEqual(Object.keys(images).sort(), binaries.sort())
  for (const [name, encoded] of Object.entries(images)) {
    const file = read('build/' + name)
    assert.ok(file.length && file.equals(Buffer.from(atob(encoded), 'latin1')), name + ' differs between the page and the archive')
  }
}

const release = resolve(process.argv[2])
verify(release)
const work = mkdtempSync(join(tmpdir(), 'bloodos-release-'))
try {
  execFileSync('unzip', ['-q', join(release, 'bloodos.zip')], { cwd: work })
  const cwd = join(work, 'bloodos')
  verify(cwd)
  checkImages(cwd, release)
  const task = (...args) => execFileSync('blood', ['run', '--', ...args], { cwd, encoding: 'utf8' })
  const page = task('web').trim()
  assert.equal(realpathSync(page), realpathSync(join(cwd, 'build/bloodos.html')))
  task('build', 'examples/hello.blood', '-o', 'compiled.elf')
  assert.deepEqual(readFileSync(join(cwd, 'compiled.elf')), readFileSync(join(cwd, 'build/hello.elf')))
  const run = (args, input = '') => execFileSync(process.execPath, ['cli/main.mjs', ...args],
    { cwd, input, encoding: 'utf8', timeout: 30000 })
  run(['demo'])
  const twins = run(['twins', '--wasm'], 'nest 4\ncat world\nhalt\nkill 3\nmem\nhalt\n')
  assert.deepEqual(twins.match(/^\| (RED|BLUE)$/gm), ['| RED', '| BLUE', '| BLUE'])
  assert.match(twins, /Board powered off\.\nblood> kill 3\nStopped PID 3\nblood> mem\n50\/64 pages free/)
  const life = run(['shell', '--wasm', '--save', 'city.bfs', 'build/life.elf'],
    'echo glider | app > city\napp < city | app | app | app > city\nmem\nhalt\n')
  assert.match(life, /^50\/64 pages free/m)
  const resumed = run(['shell', '--restore', 'city.bfs', 'build/life.elf'], 'cat city\napp < city > city\ncat city\nhalt\n')
  assert.match(resumed, /Life 00000004\n\.{24}\n\.{24}\n\.{3}#\.{20}\n\.{4}#\.{19}\n\.{2}###\.{19}\n/)
  assert.match(resumed, /Life 00000005\n/)
  assert.match(run(['witness']), /First different UART byte [1-9]\d+/)
  assert.equal(run(['run', '--wasm', '--allow', 'Input,Output', 'build/upper.elf'], 'blood on arm64\n'), 'BLOOD ON ARM64\n')
  run(['shell', '--wasm', '--save', 'first.bfs'], 'write memo portable\nhalt\n')
  assert.match(run(['shell', '--restore', 'first.bfs', 'build/upper.elf'], 'app <memo\nhalt\n'), /^PORTABLE$/m)
} finally {
  rmSync(work, { recursive: true, force: true })
}
