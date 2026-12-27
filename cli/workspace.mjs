import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const active = new Set()
let stopping = false

export function handleSignals() {
  for (const [signal, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) {
    process.on(signal, async () => {
      if (stopping) return
      stopping = true
      const results = await Promise.allSettled([...active].map(cleanup => cleanup()))
      if (results.some(result => result.status === 'rejected')) console.error('BloodOS could not clean up a workspace.')
      process.exit(code)
    })
  }
}

export async function withWorkspace(prefix, run) {
  if (stopping) throw new Error('Shutting down')
  const dir = mkdtempSync(join(tmpdir(), prefix))
  let closed
  let stop
  let streams
  let cleaning

  function start([command, ...args], options = {}) {
    if (closed || cleaning) throw new Error('Workspace is already in use')
    const child = spawn(command, args, { ...options, cwd: dir })
    streams = child.stdio
    closed = new Promise(resolve => child.once('close', resolve))
    stop = () => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
      if (options.detached) {
        // The SDK launches several tools in its private process group.
        try { process.kill(-child.pid, 'SIGKILL') } catch (error) {
          if (error.code !== 'ESRCH') throw error
        }
      } else {
        child.kill()
        const timer = setTimeout(() => child.kill('SIGKILL'), 1500)
        closed.then(() => clearTimeout(timer))
      }
    }
    return { child, stop }
  }

  async function dispose() {
    try {
      stop?.()
      // A paused parent output can leave the child pipe unread after exit.
      for (const stream of streams ?? []) stream?.destroy()
      await closed
    } finally {
      active.delete(cleanup)
      rmSync(dir, { recursive: true, force: true })
    }
  }
  function cleanup() {
    return cleaning ??= dispose()
  }

  active.add(cleanup)
  try {
    return await run(dir, start)
  } finally {
    await cleanup()
  }
}
