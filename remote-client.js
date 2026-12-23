const { WebSocket } = require('ws')

function createRemoteClient(engine, onChange) {
  let config = null
  let socket = null
  let retry = null
  let ready = false
  let count = 0
  let error = ''

  function send(message) {
    const ws = socket
    if (ws?.readyState !== WebSocket.OPEN) return
    if (ws.bufferedAmount > 512 * 1024) return ws.terminate()
    ws.send(JSON.stringify(message), (err) => { if (err) ws.terminate() })
  }

  function publish() {
    if (ready) send({ type: 'state', state: engine.snapshot() })
  }

  function connect() {
    if (!config) return
    const endpoint = new URL('/host', config.origin)
    endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(endpoint, {
      headers: { Authorization: `Bearer ${config.hostToken}` },
      maxPayload: 64 * 1024,
      handshakeTimeout: 8000,
    })
    socket = ws
    let watchdog
    let handshake
    function expectHeartbeat() {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => ws.terminate(), 35000)
    }
    ws.on('open', () => {
      if (socket !== ws) return ws.terminate()
      expectHeartbeat()
      handshake = setTimeout(() => ws.terminate(), 6000)
      send({ type: 'register', token: config.phoneToken })
    })
    ws.on('ping', expectHeartbeat)
    ws.on('unexpected-response', (_request, response) => {
      if (socket === ws && response.statusCode === 403) error = 'Sunucu anahtarını ve sunucu ayarlarını kontrol et.'
      response.resume()
      ws.terminate()
    })
    ws.on('error', () => {})
    ws.on('close', () => {
      clearTimeout(watchdog)
      clearTimeout(handshake)
      if (socket !== ws) return
      ready = false
      count = 0
      error ||= 'Sunucuya bağlanılamadı. Tekrar deneniyor.'
      onChange()
      retry = setTimeout(connect, 5000)
    })
    ws.on('message', async (raw, binary) => {
      if (socket !== ws || binary) return
      let message
      try { message = JSON.parse(raw.toString()) } catch { return }
      if (message?.type === 'registered') {
        clearTimeout(handshake)
        error = ''
        ready = true
        publish()
        onChange()
      } else if (ready && message?.type === 'phones' && Number.isInteger(message.count)) {
        count = message.count
        if (count) publish()
        onChange()
      } else if (ready && message?.type === 'request' && Number.isSafeInteger(message.id)) {
        let data
        try {
          data = (await engine.phoneApi(message.method, message.route, message.body)).data
        } catch {
          data = { ok: false, msg: 'İşlem tamamlanamadı' }
        }
        if (socket === ws && ready) send({ type: 'result', id: message.id, data })
      }
    })
  }

  return {
    publish,
    configure(next) {
      config = next
      clearTimeout(retry)
      const previous = socket
      socket = null
      ready = false
      count = 0
      error = ''
      previous?.terminate()
      connect()
      onChange()
    },
    getStatus() {
      return {
        origin: config?.origin ?? '',
        ready,
        count,
        error,
        pairUrl: ready ? `${config.origin}/#pair=${config.phoneToken}` : null,
      }
    },
  }
}

module.exports = { createRemoteClient }
