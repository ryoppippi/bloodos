import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

function check(request, status, body, type = 'text/plain') {
  const result = spawnSync(process.execPath, ['cli/main.mjs', 'run', '--wasm', 'build/http.elf'], {
    input: Buffer.from(request),
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr.toString())
  const expected = [
    'HTTP/1.0 ' + status,
    'Content-Type: ' + type,
    'Content-Length: ' + Buffer.byteLength(body),
    'Connection: close',
    '',
    body,
  ].join('\r\n')
  assert.deepEqual(result.stdout, Buffer.from(expected))
  assert.ok(result.stdout.length <= 4096)
}

test('GET routes return text and JSON', () => {
  check('GET / HTTP/1.0\r\n\r\n', '200 OK', 'Hello, BloodOS!\n')
  check('GET /health HTTP/1.0\r\nHost: localhost\r\n\r\n', '200 OK', '{"ok":true}\n', 'application/json')
})

test('POST uppercases ASCII and preserves body line breaks', () => {
  const body = 'a\nB\r\n\r\nz!'
  check('POST /upper HTTP/1.0\r\ncOnTeNt-LeNgTh: 9\r\n\r\n' + body, '200 OK', 'A\nB\r\n\r\nZ!')
  check('POST /upper HTTP/1.0\r\n\r\n', '200 OK', '')
})

test('unknown paths and disallowed methods have distinct responses', () => {
  check('GET /missing HTTP/1.0\r\n\r\n', '404 Not Found', 'Not Found\n')
  check('GET /upper HTTP/1.0\r\n\r\n', '405 Method Not Allowed\r\nAllow: POST', 'Method Not Allowed\n')
  check('PUT / HTTP/1.0\r\n\r\n', '405 Method Not Allowed\r\nAllow: GET', 'Method Not Allowed\n')
})

test('malformed requests and ambiguous framing return 400', () => {
  for (const request of [
    '',
    'GET  HTTP/1.0\r\n\r\n',
    'GET / HTTP/1.1\r\n\r\n',
    'GET / HTTP/1.0\r\n',
    'GET / HTTP/1.0\r\nBad header\r\n\r\n',
    'POST /upper HTTP/1.0\r\nContent-Length: 2\r\n\r\nx',
    'POST /upper HTTP/1.0\r\nContent-Length: 0\r\nContent-Length: 0\r\n\r\n',
    'POST /upper HTTP/1.0\r\nTransfer-Encoding: chunked\r\n\r\n',
  ]) {
    check(request, '400 Bad Request', 'Bad Request\n')
  }
})

test('the largest reply fits and a full input cannot overflow stdout', () => {
  const header = 'POST /upper HTTP/1.0\r\n\r\n'
  check(header + 'a'.repeat(4010), '200 OK', 'A'.repeat(4010))
  check(header.padEnd(4096, 'a'), '413 Content Too Large', 'Content Too Large\n')
})
