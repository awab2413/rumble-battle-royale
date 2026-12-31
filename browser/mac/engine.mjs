// Never served. This one-session child shares the browser edition's verified
// boot, roster, battle scripts, pad handling, rule loop and private menus.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { setImmediate as yieldThread, setTimeout as delay } from 'node:timers/promises'
import { readContent, patchScripts } from '../game/content.mjs'
import { verifiedDol, controllerRange, locateController, connectPads } from '../bootstrap/us1.mjs'
import { installFreshSlot } from '../bootstrap/slot.mjs'
import { installPacing } from '../bootstrap/pacing.mjs'
import { Cadence } from '../game/cadence.mjs'
import { startBattle } from '../game/session.mjs'
import { menuResources } from '../game/resources.mjs'
import { Phase } from '../battle/index.mjs'

const require = createRequire(new URL('../../.player/mac/package.json', import.meta.url))
const core = require('./rumble.node')
const rules = require('./rules.json')
const send = message => process.send({ type: 'rumble', ...message })
const teamMode = process.argv[2] === 'teams'
const classic = process.argv[2] === 'classic'
const second = 1000, stepMs = 1001 / 60
let muted = true, controls, joy
let due, start, origin, ticks, frames, cadence
let fast = false

process.once('disconnect', () => core.stop())
process.on('message', msg => {
  if (msg.type === 'rumble-pad') joy?.input(msg)
  if (msg.type === 'rumble-control') controls?.(msg)
  if (msg.type === 'audio') muted = !!msg.muted
})

// Only the selected host gets decoded menu data. Keep typed arrays binary,
// including shared textures used by more than one model. No file endpoints.
function sendMenu(data) {
  const chunks = [], offsets = new Map()
  let size = 0
  const meta = JSON.stringify(data, (_, value) => {
    if (!ArrayBuffer.isView(value)) return value
    if (!offsets.has(value)) {
      offsets.set(value, size)
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
      const pad = -value.byteLength & 7
      if (pad) chunks.push(Buffer.alloc(pad))
      size += value.byteLength + pad
    }
    return { viewType: value.constructor.name, start: offsets.get(value), length: value.length }
  })
  const json = Buffer.from(meta)
  const header = Buffer.alloc(8 + json.length + (-json.length & 7))
  header[0] = 4
  header.writeUInt32LE(json.length, 4)
  json.copy(header, 8)
  process.send(Buffer.concat([header, ...chunks]))
}

function resetClock() {
  start = due = performance.now()
  origin = joy.gameFrame()
  ticks = frames = 0
}

function measure(now) {
  const elapsed = now - start
  if (elapsed < second) return
  const speed = Math.round(100 * stepMs * ticks / elapsed)
  const current = joy.gameFrame()
  const updates = Math.round(second * (current - origin) / elapsed)
  cadence?.record(speed, updates)
  send({ samples: joy.samples(), speed, fps: Math.round(second * frames / elapsed),
    updates, draws: joy.gameDraws(), period: cadence?.period })
  start = now
  origin = current
  ticks = frames = 0
}

async function nextFrame(_, phase) {
  // Keep up with NTSC retraces independently of Chrome's display refresh.
  // Yield even during catch-up so local and remote controls are never starved.
  if (!fast) {
    const slack = due - performance.now()
    if (slack >= 1) await delay(slack)
    else await yieldThread()
    const now = performance.now()
    cadence?.recover((now - due) / stepMs)
    // Give a short hitch up to 100 ms of recovery. A long OS pause
    // must never send the game racing through seconds of missed input.
    due = Math.max(due + stepMs, now - 6 * stepMs)
  } else await yieldThread()
  const show = !teamMode || phase === Phase.Ring
  const pcm = core.step(show, show && !muted)
  if (pcm) process.send(Buffer.concat([Buffer.from([3, 0]), pcm]))
  if (!fast) {
    ticks++
    measure(performance.now())
  }
}

function readApp(id, expected) {
  const bytes = readFileSync('save/User/Wii/title/00010001/57505345/content/0000000' + id + '.app')
  if (bytes.length !== expected) throw Error('Unexpected WiiWare content.')
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

async function boot() {
  const [mem1, mem2] = core.start(packet => {
    frames++
    process.send(packet)
  }).map(bank => new Uint8Array(bank))
  const dol = await verifiedDol(readApp(1, 2004320))
  const expected = controllerRange(dol)
  let address
  for (let frame = 0; frame < 360 && !address; frame++) {
    address = locateController(mem1, expected)
    if (!address) core.step(false, false)
  }
  if (!address) throw Error('Controller code did not load.')
  joy = connectPads(mem1, address, rules.pad, classic)
  if (classic) {
    resetClock()
    for (;;) await nextFrame()
  }

  const files = readApp(5, 21550432)
  const content = readContent(files)
  const readSlot = installFreshSlot(mem1, 0, dol, content.files.get('WazaTableData.pkc'), teamMode)
  cadence = new Cadence(installPacing(mem1, 0, dol), { native: true })
  const collection = menuResources(files, dol, content, teamMode, sendMenu)
  let scripts
  for (let i = 0; i < 600 && !scripts; i++) {
    core.step(false, false)
    scripts = patchScripts(mem2, content, { ...rules.scripts, CEnemyPii: [], CEvent_guest_appear: [] })
    if (!(i % 8)) await yieldThread()
  }
  if (!scripts) throw Error('The battle scripts did not load.')
  resetClock()
  return startBattle({ mem1, mem2, ...joy, cadence, scripts, collection, names: content.names,
    moves: content.moves, readSlot }, {
    teamMode, send,
    onControl(callback) { controls = callback },
    async advanceMenu() {
      for (let i = 0; i < 4; i++) core.step(false, false)
      await yieldThread()
    },
    save() { core.save(); resetClock() },
    restore() {
      const loaded = core.restore()
      resetClock()
      return loaded
    },
    pause() { resetClock(); return true },
    fastForward(enabled) { fast = enabled; resetClock() },
    signal: () => 0,
    nextFrame,
  })
}

boot().catch(error => {
  if (!process.connected) return core.stop()
  process.send({ type: 'rumble', error: error.message }, () => core.stop())
})
