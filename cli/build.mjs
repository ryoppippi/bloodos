import { spawn } from 'node:child_process'
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const sdk = join(import.meta.dirname, '../sdk/build.sh')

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
  const dir = mkdtempSync(join(tmpdir(), 'bloodos-build-'))
  try {
    writeFileSync(join(dir, 'main.blood'), source, { mode: 0o600 })
    await new Promise((resolve, reject) => {
      const child = spawn('sh', [sdk, 'main.blood', 'app.elf'], {
        cwd: dir, detached: true, stdio: ['ignore', 'ignore', 'pipe'],
        env: { PATH: process.env.PATH, TMPDIR: dir },
      })
      let diagnostics = ''
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', part => {
        if (diagnostics.length < 8192) diagnostics += part.slice(0, 8192 - diagnostics.length)
      })
      let expired = false
      const timer = setTimeout(() => {
        expired = true
        // The SDK spawns the compiler and linker in this private process group.
        if (child.pid) {
          try { process.kill(-child.pid, 'SIGKILL') } catch (error) {
            if (error.code !== 'ESRCH') reject(error)
          }
        }
      }, 45000)
      child.once('error', reject)
      child.once('close', code => {
        clearTimeout(timer)
        if (expired) reject(new Error('Compiler time limit reached'))
        else if (code !== 0) reject(new Error(diagnostics.replaceAll(dir, '<build>').trim() || 'Compilation failed'))
        else resolve()
      })
    })
    return readBounded(join(dir, 'app.elf'), 131072)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function programFrom(path) {
  if (path?.endsWith('.elf')) return readBounded(path, 131072)
  if (path?.endsWith('.blood')) return compile(readBounded(path, 65536))
  throw new Error('Expected a .blood source file or .elf application')
}
