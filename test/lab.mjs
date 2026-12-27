import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { test } from 'node:test'
import { createLab } from '../cli/lab.mjs'

const host = '127.0.0.1'
const html = "connect-src 'none'; const key = 'BLOODOS_LOCAL_COMPILER_DISABLED'"

async function start(t, compile) {
  const server = createLab(html, compile)
  assert.equal(server.listening, false)
  server.listen(0, host)
  await once(server, 'listening')
  t.after(() => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  const { port } = server.address()
  function open(method, path, headers) {
    return request({ host, port, method, path, headers, agent: false })
  }
  async function send(method, path, headers, body) {
    const req = open(method, path, headers)
    req.end(body)
    const [res] = await once(req, 'response')
    const chunks = []
    for await (const chunk of res) chunks.push(chunk)
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.equal(res.headers['access-control-allow-origin'], undefined)
    return { status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks) }
  }
  const page = await send('GET', '/')
  assert.equal(page.status, 200)
  assert.match(page.type, /^text\/html/)
  const token = /^connect-src 'self'; const key = '([a-f0-9]{64})'$/.exec(page.body.toString())?.[1]
  assert.ok(token)
  const headers = {
    origin: 'http://' + host + ':' + port,
    'content-type': 'text/plain;charset=UTF-8',
    'x-bloodos-lab': token,
  }
  const post = (body, extra) => send('POST', '/compile', { ...headers, ...extra }, body)
  return { send, open, headers, post, token, server }
}

test('each lab serves its own key and compiles exact UTF-8 bytes at both limits', async t => {
  const source = '🍵'.repeat(4096)
  const output = Buffer.alloc(131072, 255)
  let input
  const lab = await start(t, async value => { input = value; return output })
  const other = await start(t, async () => output)
  assert.ok(lab.token !== other.token)
  assert.equal((await lab.post(source, { 'x-bloodos-lab': other.token })).status, 403)
  const result = await lab.post(source)
  assert.equal(input, source)
  assert.equal(result.status, 200)
  assert.equal(result.type, 'application/octet-stream')
  assert.deepEqual(result.body, output)
})

test('browsers omit the default port from both Host and Origin', async t => {
  const { post, send, server } = await start(t, async () => Buffer.from('elf'))
  server.prependListener('request', req => {
    Object.defineProperty(req.socket, 'localPort', { value: 80 })
  })
  const headers = { host, origin: 'http://' + host }
  assert.equal((await send('GET', '/', headers)).status, 200)
  assert.equal((await post('x', headers)).status, 200)
  assert.equal((await post('x', { ...headers, origin: 'http://127.0.0.1:8080' })).status, 403)
  assert.equal((await post('x', { host: 'localhost', origin: 'http://localhost' })).status, 403)
})

test('denies foreign requests, unsupported routes and malformed sources before compiling', async t => {
  let calls = 0
  const { send, post, headers } = await start(t, async () => { calls++ })
  for (const extra of [
    { host: 'localhost' }, { host: host + ':0' }, { origin: 'null' },
    { origin: 'https://example.invalid' }, { 'sec-fetch-site': 'cross-site' },
  ]) {
    assert.equal((await send('GET', '/', extra)).status, 403)
    assert.equal((await post('x', extra)).status, 403)
  }
  for (const name of ['origin', 'x-bloodos-lab']) {
    const incomplete = { ...headers }
    delete incomplete[name]
    assert.equal((await send('POST', '/compile', incomplete, 'x')).status, 403)
  }
  for (const [method, path] of [
    ['GET', '/compile'], ['GET', '/?x'], ['POST', '/compile?x'], ['OPTIONS', '/compile'],
  ]) assert.equal((await send(method, path, headers)).status, 404)
  for (const type of ['application/json', 'text/plain; charset=latin1']) {
    assert.equal((await post('x', { 'content-type': type })).status, 415)
  }
  for (const body of ['', 'a\0b', Buffer.from([0xc0, 0xaf])]) {
    assert.equal((await post(body)).status, 400)
  }
  const large = 'x'.repeat(16385)
  assert.equal((await post(large)).status, 413)
  assert.equal((await post(large, { 'transfer-encoding': 'chunked' })).status, 413)
  assert.equal(calls, 0)
})

test('bounds UTF-8 diagnostics, suppresses the key and rejects invalid output', async t => {
  const { post, token } = await start(t, async source => {
    if (source === 'large') return Buffer.alloc(131073)
    if (source === 'wrong') return 'text'
    throw new Error(source === 'secret' ? token : 'error: ' + 'あ'.repeat(8192))
  })
  const result = await post('bad')
  assert.equal(result.status, 422)
  assert.match(result.type, /^text\/plain/)
  assert.ok(result.body.length <= 8192)
  assert.match(result.body.toString(), /^error: あ+$/)
  assert.ok(!(await post('secret')).body.includes(token))
  for (const source of ['large', 'wrong']) assert.equal((await post(source)).status, 502)
})

test('disconnecting cannot overlap compilers and the slot is reusable', async t => {
  const started = Promise.withResolvers()
  const pending = Promise.withResolvers()
  const { open, headers, post } = await start(t, async () => {
    started.resolve()
    return pending.promise
  })
  const req = open('POST', '/compile', headers)
  req.on('error', () => {})
  req.end('first')
  try {
    await started.promise
    assert.equal((await post('second')).status, 503)
    req.destroy()
    await once(req, 'close').catch(error => assert.equal(error.code, 'ECONNRESET'))
    assert.equal((await post('third')).status, 503)
  } finally {
    pending.resolve(Buffer.from('ok'))
  }
  assert.equal((await post('fourth')).status, 200)
})

test('incomplete or ambiguous pages cannot enable the local compiler', () => {
  assert.throws(() => createLab('', async () => {}), /Rebuild/)
  assert.throws(() => createLab(html + html, async () => {}), /Rebuild/)
})
