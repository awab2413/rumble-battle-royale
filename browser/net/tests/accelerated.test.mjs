import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { createRoomServer } from '../server.mjs'
import { fixture } from './fixture.mjs'

function localSocket(t, url, { origin = new URL(url).origin, mode = 'teams', headers } = {}) {
  const socket = new WebSocket(url.replace('http:', 'ws:') + 'local-game/' + mode, { origin, headers })
  socket.on('error', () => {})
  t.after(() => socket.terminate())
  return socket
}

test('the game helper is opt-in and unavailable on public origins', async t => {
  const { url, root } = await fixture(t)
  const head = await fetch(url, { method: 'HEAD' })
  assert.equal(head.headers.get('X-Rumble-Mac'), null)
  await assert.rejects(once(localSocket(t, url), 'open'))
  await assert.rejects(createRoomServer({ root, publicOrigin: 'https://game.invalid', hd: true }), /local/)
})

test('a local HD process requires the exact host, origin and allowed game mode', async t => {
  const { url } = await fixture(t, { hd: true })
  const head = await fetch(url, { method: 'HEAD' })
  assert.equal(head.headers.get('X-Rumble-Mac'), '1')
  for (const options of [{ origin: 'https://game.invalid' }, { origin: 'null' },
    { mode: 'teams?path=ignored' }, { mode: 'game.wad' }, { headers: { Host: 'game.invalid' } }]) {
    await assert.rejects(once(localSocket(t, url, options), 'open'))
  }
  for (const file of ['game.wad', '.player/mac/rumble.node', 'local-game/teams']) {
    assert.equal((await fetch(url + file)).status, 404)
  }
})

test('a second launch cannot replace a running session or supply a file path', async t => {
  const { url } = await fixture(t, { hd: true })
  const first = localSocket(t, url)
  await once(first, 'open')
  const extra = localSocket(t, url)
  const [rejected] = await once(extra, 'message')
  assert.match(JSON.parse(rejected).error, /already running/)
  first.send(JSON.stringify({ path: 'game.wad' }))
  const [code] = await once(first, 'close')
  assert.equal(code, 1008)
})

test('reject mismatched game bytes before loading a core or writing a Wii directory', async t => {
  const { url } = await fixture(t, { hd: true })
  const first = localSocket(t, url)
  await once(first, 'open')
  first.send(Buffer.alloc(48))
  const [response] = await once(first, 'message')
  assert.match(JSON.parse(response).error, /US v1/)
})

test('quitting the launcher closes a connected HD tab without waiting for a tab reload', async t => {
  const { url, server } = await fixture(t, { hd: true })
  const tab = localSocket(t, url)
  await once(tab, 'open')
  const closed = once(tab, 'close')
  await server.shutdown()
  await closed
  assert.equal(tab.readyState, WebSocket.CLOSED)
})
