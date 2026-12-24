const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const { once } = require('node:events')
const { test } = require('node:test')
const { WebSocket } = require('ws')
const { createRelay } = require('./server')
const { createRemoteClient } = require('../remote-client')

const token = () => randomBytes(32).toString('hex')

function nextMessage(socket) {
  return once(socket, 'message').then(([raw]) => JSON.parse(raw.toString()))
}

test('pairs a phone, relays the current state and only permits app commands', { timeout: 12000 }, async (t) => {
  const origin = 'http://127.0.0.1'
  const hostToken = token()
  const phoneToken = token()
  const server = createRelay({ origin, hostToken })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const local = `http://127.0.0.1:${server.address().port}`
  const socket = local.replace('http:', 'ws:')
  const remoteSockets = new Set()
  const requests = []
  const snapshot = { phase: 'ChampSelect' }
  let notify
  const remote = createRemoteClient({
    snapshot: () => snapshot,
    async phoneApi(method, route, body) {
      requests.push({ method, route, body })
      return { data: { ok: true } }
    },
  }, () => notify?.())
  t.after(async () => {
    for (const ws of remoteSockets) ws.terminate()
    remote.configure(null)
    await new Promise((resolve) => server.close(resolve))
  })

  function connect(path, options) {
    const ws = new WebSocket(socket + path, options)
    remoteSockets.add(ws)
    return ws
  }
  async function rejected(path, options) {
    const ws = connect(path, options)
    const [error] = await once(ws, 'error')
    assert.match(error.message, /403/)
  }
  async function pair(value) {
    const ws = connect('/phone', { origin })
    await once(ws, 'open')
    const response = Promise.race([nextMessage(ws), once(ws, 'close').then(([code]) => ({ code }))])
    ws.send(JSON.stringify({ type: 'pair', token: value }))
    return { ws, response: await response }
  }
  async function startHost(value) {
    const ready = new Promise((resolve) => { notify = () => { if (remote.getStatus().ready) resolve() } })
    remote.configure({ origin: local, hostToken, phoneToken: value })
    await ready
  }

  const response = await fetch(local)
  assert.match(await response.text(), /leaguedraft-relay/)
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  assert.match((await fetch(local + '/build-ui.js')).headers.get('content-type'), /javascript/)
  assert.match((await fetch(local + '/build-ui.css')).headers.get('content-type'), /text\/css/)
  assert.equal((await fetch(local + '/pair')).status, 404)
  await rejected('/host', { headers: { Authorization: `Bearer ${token()}` } })
  await rejected('/phone', { origin: 'https://different.example' })
  assert.equal((await pair(phoneToken)).response.code, 1012)

  await startHost(phoneToken)
  assert.equal((await pair(token())).response.code, 4001)
  const { ws, response: first } = await pair(phoneToken)
  assert.deepEqual(first, { type: 'state', state: snapshot })

  const result = nextMessage(ws)
  ws.send(JSON.stringify({ type: 'request', id: 1, method: 'POST', route: '/api/pick', body: { championId: 42 } }))
  assert.deepEqual(await result, { type: 'result', id: 1, data: { ok: true } })
  assert.deepEqual(requests, [{ method: 'POST', route: '/api/pick', body: { championId: 42 } }])

  for (const [id, method, route, body] of [
    [2, 'GET', '/api/builds/champions'],
    [3, 'POST', '/api/builds', { championId: 42, role: 'mid' }],
    [4, 'POST', '/api/favorites', { championId: 42, value: true }],
  ]) {
    const received = nextMessage(ws)
    ws.send(JSON.stringify({ type: 'request', id, method, route, body }))
    assert.deepEqual(await received, { type: 'result', id, data: { ok: true } })
    assert.deepEqual(requests.at(-1), { method, route, body })
  }
  const closed = once(ws, 'close')
  ws.send(JSON.stringify({ type: 'request', id: 5, method: 'GET', route: '/pair' }))
  assert.equal((await closed)[0], 1008)
  assert.equal(requests.length, 4)

  const second = await pair(phoneToken)
  const disconnected = once(second.ws, 'close')
  const newToken = token()
  await startHost(newToken)
  await disconnected
  assert.equal((await pair(phoneToken)).response.code, 4001)
  assert.deepEqual((await pair(newToken)).response.state, snapshot)
})
