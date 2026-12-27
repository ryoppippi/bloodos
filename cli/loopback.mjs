export function localRequest(req, { allowLocalhost = false } = {}) {
  const { host, origin, 'sec-fetch-site': site } = req.headers
  const port = req.socket.localPort
  const suffix = port === 80 ? '' : ':' + port
  return req.socket.remoteAddress === '127.0.0.1'
    && req.headersDistinct.host?.length === 1
    && (host === '127.0.0.1' + suffix || (allowLocalhost && host === 'localhost' + suffix))
    && (origin === undefined || origin === 'http://' + host)
    && (site === undefined || site === 'same-origin' || site === 'none')
}
