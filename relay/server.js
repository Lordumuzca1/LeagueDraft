const { createServer } = require('node:http')
const { timingSafeEqual } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { WebSocketServer, WebSocket } = require('ws')

const tokenPattern = /^[a-f0-9]{64}$/
const methods = new Map([
  ['/api/runes', 'GET'],
  ['/api/builds/champions', 'GET'],
  ['/api/builds', 'POST'],
  ['/api/favorites', 'POST'],
  ['/api/accept', 'POST'],
  ['/api/decline', 'POST'],
  ['/api/pick', 'POST'],
  ['/api/runes/apply', 'POST'],
  ['/api/autoaccept', 'POST'],
])

const assets = new Map([
  ['/build-ui.js', 'application/javascript; charset=utf-8'],
  ['/build-ui.css', 'text/css; charset=utf-8'],
])

function sameToken(a, b) {
  return typeof a === 'string' && tokenPattern.test(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

function createRelay({ origin, hostToken, page = readFileSync(join(__dirname, '../phone.html')), icon = readFileSync(join(__dirname, '../icon.png')) }) {
  if (!tokenPattern.test(hostToken)) throw new Error('LD_RELAY_HOST_TOKEN must contain 64 lowercase hexadecimal characters')
  const url = new URL(origin)
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.origin !== origin || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))) {
    throw new Error('LD_RELAY_ORIGIN must be an HTTPS origin without a path')
  }
  const socketOrigin = origin.replace(/^http/, 'ws')
  const html = page.toString().replace('<title>', '<meta name="leaguedraft-relay" content="1"><title>')
  const buildAssets = new Map(Array.from(assets, ([name]) => [name, readFileSync(join(__dirname, '..', name.slice(1)))]))
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.method === 'GET' && req.url === '/icon.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' }).end(icon)
      return
    }
    if (req.method === 'GET' && buildAssets.has(req.url)) {
      res.writeHead(200, { 'Content-Type': assets.get(req.url) }).end(buildAssets.get(req.url))
      return
    }
    if (req.method !== 'GET' || req.url !== '/') {
      res.writeHead(404).end()
      return
    }
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https://raw.communitydragon.org https://ddragon.leagueoflegends.com; connect-src ${socketOrigin}; base-uri 'none'; frame-ancestors 'none'`)
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html)
  })
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 })
  const phones = new Set()
  const calls = new Map()
  let host = null
  let phoneToken = null
  let sequence = 0

  function send(ws, message) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    if (ws.bufferedAmount > 512 * 1024) {
      ws.terminate()
      return
    }
    ws.send(JSON.stringify(message), (err) => { if (err) ws.terminate() })
  }

  function disconnectPhones(code, reason) {
    for (const phone of phones) phone.close(code, reason)
    phones.clear()
    for (const call of calls.values()) clearTimeout(call.timer)
    calls.clear()
  }

  server.on('upgrade', (req, socket, head) => {
    const isHost = req.url === '/host' && sameToken(req.headers.authorization?.slice(7), hostToken) &&
      req.headers.authorization?.startsWith('Bearer ')
    const isPhone = req.url === '/phone' && req.headers.origin === origin
    if ((!isHost && !isPhone) || wss.clients.size >= 32) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (isHost) {
        if (host) host.terminate()
        disconnectPhones(1012, 'host reconnecting')
        phoneToken = null
        host = ws
      }
      ws.isAlive = true
      const handshake = setTimeout(() => {
        if (isHost ? !phoneToken : !phones.has(ws)) ws.terminate()
      }, 5000)
      ws.on('error', () => ws.terminate())
      ws.on('pong', () => { ws.isAlive = true })
      ws.on('close', () => {
        clearTimeout(handshake)
        if (ws === host) {
          host = null
          phoneToken = null
          disconnectPhones(1012, 'host offline')
        }
        if (phones.delete(ws)) {
          for (const [key, call] of calls) {
            if (call.phone === ws) {
              clearTimeout(call.timer)
              calls.delete(key)
            }
          }
          send(host, { type: 'phones', count: phones.size })
        }
      })
      ws.on('message', (raw, binary) => {
        let data
        try { data = binary ? null : JSON.parse(raw.toString()) } catch { /* invalid frame */ }
        if (!data || typeof data !== 'object' || Array.isArray(data)) return ws.close(1008, 'invalid frame')
        if (isHost) {
          if (ws !== host) return
          if (data.type === 'register' && typeof data.token === 'string' && tokenPattern.test(data.token)) {
            if (phoneToken && phoneToken !== data.token) disconnectPhones(4001, 'code changed')
            phoneToken = data.token
            send(host, { type: 'registered' })
            send(host, { type: 'phones', count: phones.size })
          } else if (data.type === 'state' && phoneToken && data.state && typeof data.state === 'object') {
            for (const phone of phones) send(phone, { type: 'state', state: data.state })
          } else if (data.type === 'result' && calls.has(data.id)) {
            const call = calls.get(data.id)
            calls.delete(data.id)
            clearTimeout(call.timer)
            send(call.phone, { type: 'result', id: call.id, data: data.data })
          }
          return
        }

        if (!phones.has(ws)) {
          if (data.type !== 'pair') return ws.close(1008, 'pair first')
          if (!host || !phoneToken) return ws.close(1012, 'host offline')
          if (!sameToken(data.token, phoneToken)) return ws.close(4001, 'invalid code')
          if (phones.size >= 8) return ws.close(1013, 'busy')
          phones.add(ws)
          send(host, { type: 'phones', count: phones.size })
          return
        }

        if (data.type !== 'request' || !Number.isSafeInteger(data.id) || methods.get(data.route) !== data.method ||
            !methods.has(data.route) || raw.length > 4096) return ws.close(1008, 'invalid request')
        if (calls.size >= 16 || !host || [...calls.values()].some((call) => call.phone === ws)) {
          return send(ws, { type: 'result', id: data.id, data: { ok: false, msg: 'Önceki işlem tamamlanıyor' } })
        }
        const id = ++sequence
        const timer = setTimeout(() => {
          calls.delete(id)
          send(ws, { type: 'result', id: data.id, data: { ok: false, msg: 'Cevap alınamadı. Tekrar denemeden önce durumu kontrol et.' } })
        }, 9500)
        calls.set(id, { phone: ws, id: data.id, timer })
        send(host, { type: 'request', id, method: data.method, route: data.route, body: data.body })
      })
    })
  })

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) ws.terminate()
      else {
        ws.isAlive = false
        ws.ping()
        if (phones.has(ws)) send(ws, { type: 'heartbeat' })
      }
    }
  }, 15000)
  server.on('close', () => {
    clearInterval(heartbeat)
    for (const ws of wss.clients) ws.terminate()
    wss.close()
  })
  return server
}

if (require.main === module) {
  const server = createRelay({
    origin: process.env.LD_RELAY_ORIGIN || process.env.RENDER_EXTERNAL_URL,
    hostToken: process.env.LD_RELAY_HOST_TOKEN,
  })
  const port = Number(process.env.PORT || 8080)
  const bind = process.env.LD_RELAY_BIND || (process.env.RENDER === 'true' ? '0.0.0.0' : '127.0.0.1')
  server.listen(port, bind, () => console.log(`LeagueDraft relay listening on ${bind}:${port}`))
}

module.exports = { createRelay }
