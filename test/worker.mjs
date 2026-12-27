import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

test('serial input wakes an idle CPU without funding extra execution while busy', () => {
  const html = readFileSync('web/index.html', 'utf8')
  const source = html.split('id="worker-source">')[1].split('</script>')[0]
  let now = 0
  let scheduled
  let instructions = 0
  let idle = true
  const cpu = {
    step(n) { instructions += n; return idle ? 1 : 0 },
    rx() { idle = false; return 1 },
    instruction() {}, ticks() {}, pc() {}, el() {},
  }
  const worker = {
    createMachine: () => cpu,
    performance: { now: () => now },
    setTimeout(fn, delay) { scheduled = { fn, at: now + delay }; return 1 },
    clearTimeout() { scheduled = undefined },
    postMessage(message) { assert.notEqual(message.state, 'fault', message.message) },
  }
  runInNewContext(source, worker)
  const send = data => worker.onmessage({ data })
  function tick() {
    if (scheduled && scheduled.at <= now) {
      const { fn } = scheduled
      scheduled = undefined
      fn()
    }
  }

  const cap = 10_000_000
  send({ type: 'boot', cap, queueLimit: 4096 })
  tick()
  assert.equal(scheduled, undefined)
  instructions = 0
  for (now = 1; now <= 100; now++) {
    send({ type: 'input', bytes: [65] })
    tick()
  }
  assert.ok(instructions >= cap / 10 - 50000, 'Busy input must not postpone execution indefinitely')
  assert.ok(instructions <= cap / 10 + 50000, `Executed ${instructions} instructions in 100 ms`)
  send({ type: 'pause', value: true })
  send({ type: 'input', bytes: [66] })
  assert.equal(scheduled, undefined)
  send({ type: 'pause', value: false })
  assert.ok(scheduled)
})
