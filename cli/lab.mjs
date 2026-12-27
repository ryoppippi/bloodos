import { isUtf8 } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const sourceLimit = 16 * 1024
const text = 'text/plain; charset=utf-8'

function permitted(req, token) {
  const host = '127.0.0.1:' + req.socket.localPort
  const { origin, 'sec-fetch-site': site } = req.headers
  if (req.socket.remoteAddress !== '127.0.0.1' || req.headersDistinct.host?.length !== 1
    || req.headers.host !== host) return false
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false
  if (origin !== undefined && origin !== 'http://' + host) return false
  return req.method === 'GET' || (origin !== undefined && site !== 'none'
    && req.headers['x-bloodos-lab'] === token)
}

function diagnostics(error, token) {
  const message = error instanceof Error ? error.message : ''
  if (!message || message.includes(token)) return 'Compilation failed'
  const bytes = Buffer.from(message.slice(0, 8192))
  let end = Math.min(bytes.length, 8192)
  while ((bytes[end] & 0xc0) === 0x80) end--
  return bytes.subarray(0, end)
}

export function createLab(html, compile) {
  if (html.split("connect-src 'none'").length !== 2 || html.split('BLOODOS_LOCAL_COMPILER_DISABLED').length !== 2) {
    throw new Error('Rebuild the offline page before starting the lab')
  }
  const token = randomBytes(32).toString('hex')
  const page = html.replace("connect-src 'none'", "connect-src 'self'")
    .replace('BLOODOS_LOCAL_COMPILER_DISABLED', token)
  let busy = false
  const server = createServer({
    maxHeaderSize: 8192,
    headersTimeout: 5000,
    requestTimeout: 10000,
    connectionsCheckingInterval: 1000,
  }, async (req, res) => {
    function send(status, body, type = text) {
      if (res.destroyed) return
      res.writeHead(status, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Frame-Options': 'DENY',
        'Connection': 'close',
      }).end(body)
    }

    if (!permitted(req, token)) return send(403)
    if (req.method === 'GET' && req.url === '/') return send(200, page, 'text/html; charset=utf-8')
    if (req.method !== 'POST' || req.url !== '/compile') return send(404)
    if (req.headersDistinct['content-type']?.length !== 1 || req.headers['content-encoding']
      || !/^text\/plain(?:\s*;\s*charset=(?:utf-8|"utf-8"))?$/i.test(req.headers['content-type'])) {
      return send(415)
    }
    if (Number(req.headers['content-length']) > sourceLimit) return send(413)
    if (busy) return send(503, 'Compiler busy')

    busy = true
    try {
      const body = Buffer.alloc(sourceLimit)
      let size = 0
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        if (size + chunk.length > sourceLimit) return send(413)
        size += chunk.copy(body, size)
      }
      const source = body.subarray(0, size)
      if (!req.complete || !size || !isUtf8(source) || source.includes(0)) return send(400)
      if (res.destroyed) return

      // Keep the slot until the caller's time-limited compiler exits, even after a disconnect.
      let output
      try {
        output = await compile(source.toString())
      } catch (error) {
        return send(422, diagnostics(error, token))
      }
      if (!Buffer.isBuffer(output) || !output.length || output.length > 131072) {
        return send(502, 'Invalid compiler output')
      }
      send(200, output, 'application/octet-stream')
    } catch {
      send(400)
    } finally {
      busy = false
    }
  })
  server.maxConnections = 16
  server.maxRequestsPerSocket = 1
  server.setTimeout(55000)
  return server
}
