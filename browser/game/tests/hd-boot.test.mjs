import assert from 'node:assert/strict'
import test from 'node:test'
import { startLocalGame } from '../hd-boot.mjs'

function boot(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sockets = [], packets = [], errors = []
  const file = new ArrayBuffer(10)
  let retries = 0
  startLocalGame(() => {
    const socket = {
      sent: [],
      send(packet) { this.sent.push(packet) },
      close() { this.closed = true },
    }
    sockets.push(socket)
    return socket
  }, file, {
    receive: event => packets.push(event.data),
    fail: message => errors.push(message),
    retrying: () => retries++,
  })
  sockets[0].onopen()
  return { sockets, packets, errors, file, retries: () => retries, tick: ms => t.mock.timers.tick(ms) }
}

test('a silent HD launch retries once after the old connection closes', t => {
  const { sockets, file, packets, errors, retries, tick } = boot(t)
  const first = sockets[0]
  assert.equal(first.sent[0], file)
  tick(15000)
  assert.equal(first.closed, true)
  assert.equal(first.onmessage, null)
  assert.equal(retries(), 1)
  tick(5000)
  assert.equal(sockets.length, 1)
  first.onclose()
  tick(1000)
  const second = sockets[1]
  second.onopen()
  assert.equal(second.sent[0], file)
  second.onmessage({ data: 'ready' })
  tick(60000)
  second.onmessage({ data: 'picture' })
  assert.deepEqual(packets, ['ready', 'picture'])
  assert.deepEqual(errors, [])
  assert.equal(sockets.length, 2)
  assert.ok(!second.closed)
})

test('a busy host, a rejected WAD or any actual picture rules out a restart', t => {
  for (const data of ['already running', 'invalid file', new ArrayBuffer(8)]) {
    const { sockets, packets, retries, tick } = boot(t)
    sockets[0].onmessage({ data })
    tick(60000)
    assert.deepEqual(packets, [data])
    assert.ok(!sockets[0].closed)
    assert.equal(retries(), 0)
    t.mock.timers.reset()
  }
})

test('two silent HD attempts end in a visible error', t => {
  const { sockets, errors, retries, tick } = boot(t)
  tick(15000)
  sockets[0].onclose()
  tick(1000)
  sockets[1].onopen()
  tick(60000)
  assert.equal(sockets[1].closed, true)
  assert.equal(retries(), 1)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /did not start/)
  assert.equal(sockets.length, 2)
})

test('losing the connection during startup reports one error and cancels the timer', t => {
  const { sockets, errors, retries, tick } = boot(t)
  sockets[0].onerror()
  sockets[0].onclose?.()
  tick(60000)
  assert.equal(errors.length, 1)
  assert.equal(retries(), 0)
})
