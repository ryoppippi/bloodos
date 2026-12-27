import { createServer } from 'node:http'

const limit = 4096

function permitted(req) {
  const { host, origin, 'sec-fetch-site': site } = req.headers
  const port = req.socket.localPort
  const suffix = port === 80 ? '' : ':' + port
  return req.socket.remoteAddress === '127.0.0.1'
    && req.headersDistinct.host?.length === 1
    && (host === '127.0.0.1' + suffix || host === 'localhost' + suffix)
    && (origin === undefined || origin === 'http://' + host)
    && (site === undefined || site === 'same-origin' || site === 'none')
}

function respond(res, output) {
  if (!Buffer.isBuffer(output) || output.length > limit) return res.writeHead(502).end()
  const end = output.indexOf('\r\n\r\n')
  if (end < 0) return res.writeHead(502).end()

  const [line, ...headers] = output.toString('latin1', 0, end).split('\r\n')
  const status = /^HTTP\/1\.0 (?!204|205)([245]\d\d) [ -~]+$/.exec(line)
  let type
  for (const header of headers) {
    const field = /^([\w-]+):([\t -~]*)$/.exec(header)
    if (!field) return res.writeHead(502).end()
    if (field[1].toLowerCase() === 'content-type') {
      if (type !== undefined) return res.writeHead(502).end()
      type = field[2].trim().toLowerCase()
    }
  }
  if (!status || (type !== 'text/plain' && type !== 'application/json')) {
    return res.writeHead(502).end()
  }
  const body = output.subarray(end + 4)
  res.writeHead(Number(status[1]), {
    'Content-Type': type,
    'Content-Length': body.length,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  }).end(body)
}

export function createHttpBridge(run) {
  let busy = false
  const server = createServer({
    maxHeaderSize: 8192,
    headersTimeout: 5000,
    requestTimeout: 10000,
    connectionsCheckingInterval: 1000,
  }, async (req, res) => {
    res.setHeader('Connection', 'close')
    if (!permitted(req)) return res.writeHead(403).end()
    if (!/^\/[!-~]*$/.test(req.url) || req.url.includes('#')) return res.writeHead(400).end()
    if (busy) return res.writeHead(503).end()

    const prefix = req.method + ' ' + req.url + ' HTTP/1.0\r\nContent-Length: '
    const header = size => prefix + size + '\r\n\r\n'
    const fits = size => header(size).length + size <= limit
    if (!fits(Number(req.headers['content-length'] ?? 0))) return res.writeHead(413).end()

    busy = true
    try {
      const body = Buffer.alloc(limit)
      let size = 0
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        if (!fits(size + chunk.length)) return res.writeHead(413).end()
        size += chunk.copy(body, size)
      }
      if (!req.complete || res.destroyed) return
      const input = Buffer.concat([Buffer.from(header(size)), body.subarray(0, size)])
      respond(res, await run(input))
    } catch {
      if (!res.destroyed && !res.headersSent) res.writeHead(502).end()
    } finally {
      busy = false
    }
  })
  server.maxConnections = 16
  server.maxRequestsPerSocket = 1
  server.setTimeout(10000)
  return server
}
