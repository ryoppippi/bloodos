import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { readFileSync } from 'node:fs'
import { runApp } from '../cli/board.mjs'
import { test } from 'node:test'
import { createHttpBridge } from '../cli/http.mjs'

const host = '127.0.0.1'
const reply = Buffer.from('HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\n\r\nok')

async function start(t, run) {
  const server = createHttpBridge(run)
  assert.equal(server.listening, false)
  server.listen(0, host)
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const { port } = server.address()
  const send = async (options = {}, body) => {
    const req = request({ host, port, agent: false, ...options })
    req.end(body)
    const [res] = await once(req, 'response')
    const chunks = []
    for await (const chunk of res) chunks.push(chunk)
    return { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }
  }
  return { send, port, server }
}

test('only canonical request bytes and safe response fields cross the boundary', async t => {
  const body = Buffer.from([0, 255, 13, 10])
  let input
  const { send, port } = await start(t, async data => {
    input = data
    return Buffer.from([
      'HTTP/1.0 404 Missing', 'Content-Type: application/json', 'Content-Length: 999',
      'Set-Cookie: example=1', 'Access-Control-Allow-Origin: *', 'Location: /other', '', '{}',
    ].join('\r\n'))
  })
  const headers = { origin: 'http://' + host + ':' + port, cookie: 'example=2', authorization: 'fixture' }
  const res = await send({ method: 'POST', path: '/upper?q=%20', headers }, body)
  assert.deepEqual(input, Buffer.concat([
    Buffer.from('POST /upper?q=%20 HTTP/1.0\r\nContent-Length: 4\r\n\r\n'), body,
  ]))
  assert.equal(res.status, 404)
  assert.equal(res.headers['content-type'], 'application/json')
  assert.equal(res.headers['content-length'], '2')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  for (const name of ['location', 'access-control-allow-origin', 'set-cookie']) {
    assert.equal(res.headers[name], undefined)
  }
  assert.deepEqual(res.body, Buffer.from('{}'))
})

test('rejects foreign origins, hosts and non-origin targets before running', async t => {
  let calls = 0
  const { send, port } = await start(t, async () => { calls++; return reply })
  for (const headers of [
    { origin: 'null' }, { origin: 'http://localhost:' + port },
    { host: 'example.invalid:' + port }, { host: host + ':0' }, { 'sec-fetch-site': 'cross-site' },
  ]) {
    assert.equal((await send({ method: 'POST', headers })).status, 403)
  }
  for (const path of ['http://127.0.0.1/', '/#fragment']) {
    assert.equal((await send({ path })).status, 400)
  }
  assert.equal(calls, 0)
})

test('bounds declared and streamed bodies including framing', async t => {
  const inputs = []
  const { send } = await start(t, async input => { inputs.push(input); return reply })
  const size = 4096 - 'POST / HTTP/1.0\r\nContent-Length: 0000\r\n\r\n'.length
  assert.equal((await send({ method: 'POST' }, Buffer.alloc(size))).status, 200)
  for (const headers of [{}, { 'transfer-encoding': 'chunked' }]) {
    assert.equal((await send({ method: 'POST', headers }, Buffer.alloc(size + 1))).status, 413)
  }
  assert.deepEqual(inputs.map(input => input.length), [4096])
})

test('failed, malformed or executable guest output yields an empty 502', async t => {
  const outputs = [
    undefined, Buffer.alloc(4097), Buffer.from('invalid'),
    ...['302 Found\r\nContent-Type: text/plain', '200 OK\r\nContent-Type: text/html',
      '200 OK\r\nContent-Type: text/plain\r\nContent-Type: application/json',
      '200 OK\r\nbad header', '200 OK'].map(lines => Buffer.from('HTTP/1.0 ' + lines + '\r\n\r\nx')),
  ]
  const { send } = await start(t, async () => {
    if (!outputs.length) throw new Error('guest failed')
    return outputs.shift()
  })
  const count = outputs.length + 1
  for (let i = 0; i < count; i++) {
    const res = await send()
    assert.equal(res.status, 502)
    assert.equal(res.body.length, 0)
  }
})

test('an interrupted upload releases the single slot without invoking the guest', async t => {
  const inputs = []
  const { server, port, send } = await start(t, async data => { inputs.push(data); return reply })
  const incoming = once(server, 'request')
  const req = request({ host, port, method: 'POST', headers: { 'content-length': 10 } })
  req.on('error', () => {})
  req.write('a')
  const [upload] = await incoming
  const closed = new Promise(resolve => upload.once('close', resolve))
  assert.equal((await send()).status, 503)
  req.destroy()
  await closed
  assert.equal((await send()).status, 200)
  assert.deepEqual(inputs, [Buffer.from('GET / HTTP/1.0\r\nContent-Length: 0\r\n\r\n')])
})

test('disconnecting does not release a running guest', async t => {
  const started = Promise.withResolvers()
  const finished = Promise.withResolvers()
  const { port, send } = await start(t, async () => {
    started.resolve()
    return finished.promise
  })
  const req = request({ host, port })
  req.on('error', () => {})
  req.end()
  await started.promise
  const closed = new Promise(resolve => req.once('close', resolve))
  req.destroy()
  await closed
  try {
    assert.equal((await send()).status, 503)
  } finally {
    finished.resolve(reply)
  }
})

test('the Blood guest receives a fresh request through the local listener', async t => {
  const program = readFileSync('build/http.elf')
  const { send } = await start(t, async data => {
    const result = await runApp(program, data, true)
    assert.equal(result.status, 0)
    return result.output
  })
  const health = await send({ path: '/health' })
  assert.equal(health.status, 200)
  assert.equal(health.headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(health.body), { ok: true })
  const upper = await send({ path: '/upper', method: 'POST' }, 'blood lives\n')
  assert.equal(upper.body.toString(), 'BLOOD LIVES\n')
  assert.equal((await send({ path: '/missing' })).status, 404)
})
