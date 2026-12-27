import { once } from 'node:events'
import { closeSync, constants, fstatSync, openSync, readSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withWorkspace } from './workspace.mjs'

const root = join(import.meta.dirname, '..')

export function readBounded(path, limit) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const file = fstatSync(fd)
    if (!file.isFile() || file.size > limit) throw new Error('Expected a regular file up to ' + limit + ' bytes')
    const data = Buffer.alloc(limit + 1)
    let length = 0
    while (length < data.length) {
      const n = readSync(fd, data, length, data.length - length)
      if (n === 0) return data.subarray(0, length)
      length += n
    }
    throw new Error('File exceeds ' + limit + ' bytes')
  } finally {
    closeSync(fd)
  }
}

export async function compile(source) {
  return withWorkspace('bloodos-build-', async (dir, start) => {
    writeFileSync(join(dir, 'main.blood'), source, { mode: 0o600 })
    const builder = process.env.BLOODOS_BUILDER
    const command = builder ? [builder] : ['blood', 'run', '--']
    const { child, stop } = start([...command, 'sdk', join(dir, 'main.blood'), join(dir, 'app.elf')], {
      cwd: root, detached: true, stdio: ['ignore', 'ignore', 'pipe'],
      env: { PATH: process.env.PATH, TMPDIR: dir, HOME: dir, BLOOD_OFFLINE: '1' },
    })
    let diagnostics = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', part => {
      if (diagnostics.length < 8192) diagnostics += part.slice(0, 8192 - diagnostics.length)
    })
    let expired = false
    const timer = setTimeout(() => { expired = true; stop() }, 45000)
    try {
      const [code] = await once(child, 'close')
      if (expired) throw new Error('Compiler time limit reached')
      if (code !== 0) throw new Error(diagnostics.replaceAll(dir, '<build>').trim() || 'Compilation failed')
      return readBounded(join(dir, 'app.elf'), 131072)
    } finally {
      clearTimeout(timer)
    }
  })
}

export async function programFrom(path) {
  if (path?.endsWith('.elf')) return readBounded(path, 131072)
  if (path?.endsWith('.blood')) return compile(readBounded(path, 65536))
  throw new Error('Expected a .blood source file or .elf application')
}
