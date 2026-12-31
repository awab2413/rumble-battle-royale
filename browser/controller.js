import { readContent, memoryViews, patchScripts } from '../game/content.mjs'
import { Cadence } from '../game/cadence.mjs'
import { installPacing } from '../bootstrap/pacing.mjs'
import { installFreshSlot } from '../bootstrap/slot.mjs'
import { rumbleDigest, rumbleWad, verifiedDol, controllerRange, locateController, connectPads } from '../bootstrap/us1.mjs'
import { menuResources } from '../game/resources.mjs'
import { startBattle } from '../game/session.mjs'

const scriptWrites = /*SCRIPT_WRITES*/{}
let classicMode = false
let teamMode = false
// Appended to the dedicated Dolphin worker at build time. Only WPSE v1 is accepted.
const padWrites = /*PAD_WRITES*/[]
const waitRumble = ms => new Promise(resolve => setTimeout(resolve, ms))
const sendRumble = message => self.postMessage({ type: 'rumble', ...message })
const reportRumbleFailure = error => sendRumble({ error: error.message })

async function verifiedRumble(file) {
  classicMode = file.name === 'WPSE-Classic.wad'
  teamMode = file.name === 'WPSE-Teams.wad'
  if ((!classicMode && !teamMode && file.name !== 'WPSE.wad') || file.size !== 27330304 ||
      await rumbleDigest(await file.arrayBuffer()) !== rumbleWad) {
    throw Error('Select the tested US Pokémon Rumble WAD.')
  }
  return true
}

async function connectRumble() {
  const fs = moduleInstance.FS
  const path = '/dolphin-user/Wii/title/00010001/57505345/content/00000001.app'
  const deadline = performance.now() + 30000
  let app
  while (!app && performance.now() < deadline) {
    await waitRumble(40)
    if (fs.analyzePath(path).exists && fs.stat(path).size === 2004320) app = fs.readFile(path)
  }
  if (!app) throw Error('WiiWare content did not appear in virtual storage.')
  const dol = await verifiedDol(app)
  const resources = path.replace('00000001.app', '00000005.app')
  while (!classicMode && performance.now() < deadline &&
         (!fs.analyzePath(resources).exists || fs.stat(resources).size !== 21550432)) await waitRumble(25)
  const localFiles = classicMode ? null : fs.readFile(resources)
  const content = classicMode ? null : readContent(localFiles)
  const expected = controllerRange(dol)
  let address
  while (!address && performance.now() < deadline) {
    address = locateController(moduleInstance.HEAPU8, expected)
    if (!address) await waitRumble(35)
  }
  if (!address) throw Error('Controller code did not load. Reload and try again.')
  const base = address - 0x1b1810
  const heap = moduleInstance.HEAPU8
  const joy = connectPads(heap, address, padWrites, classicMode)
  const { samples, gameFrame } = joy
  function listen(type, handler) {
    self.addEventListener('message', event => {
      if (event.data?.type !== type) return
      event.stopImmediatePropagation()
      handler(event.data)
    }, true)
  }
  listen('rumble-pad', joy.input)
  let cadence, rendered = 0
  let wall = performance.now(), clock = readCoreTicks(), fromFrame = gameFrame()
  function resetRate() {
    wall = performance.now()
    clock = readCoreTicks()
    fromFrame = gameFrame()
    rendered = webGpuExecStats.present
  }
  const sample = setInterval(() => {
    const now = performance.now(), ticks = readCoreTicks()
    if (!samples() && now > deadline) {
      clearInterval(sample)
      reportRumbleFailure(Error('Game did not sample the controller. Reload and try again.'))
      return
    }
    if (now - wall < 350) return
    const speed = Math.round(100000 * (ticks - clock) / readCoreTicksPerSecond() / (now - wall))
    const currentFrame = gameFrame()
    const updates = Math.round(1000 * (currentFrame - fromFrame) / (now - wall))
    // GameLoop.cpp maintains the number of draws in the last 60 updates.
    const draws = joy.gameDraws()
    cadence?.record(speed, updates)
    const present = webGpuExecStats.present
    const fps = Math.round(1000 * (present - rendered) / (now - wall))
    rendered = present
    sendRumble({ samples: samples(), speed, fps, updates, draws, period: cadence?.period })
    fromFrame = currentFrame
    wall = now
    clock = ticks
  }, 1000)
  if (classicMode) return
  const readSlot = installFreshSlot(heap, base, dol, content.files.get('WazaTableData.pkc'), teamMode)
  cadence = new Cadence(installPacing(heap, base, dol))
  const collection = menuResources(localFiles, dol, content, teamMode, self.postMessage.bind(self))
  const views = memoryViews(heap, base)
  let scripts
  while (!scripts && performance.now() < deadline + 45000) {
    scripts = patchScripts(views.mem2, content, { ...scriptWrites, CEnemyPii: [], CEvent_guest_appear: [] })
    if (!scripts) await waitRumble(25)
  }
  if (!scripts) throw Error('The original battle scripts could not be verified in Wii memory.')
  const frame = new Int32Array(heap.buffer, api.getFrameSignalPtr(), 1)
  return startBattle({ ...views, ...joy, cadence, scripts, collection, names: content.names,
    moves: content.moves, readSlot }, {
    teamMode, send: sendRumble, save: saveSelector,
    onControl: callback => listen('rumble-control', callback),
    advanceMenu: () => waitRumble(50),
    async restore() {
      const state = await handleMessage('loadStateFile', { fsPath: selectorState })
      return state.loaded
    },
    pause(value) {
      if (!api.setCorePaused(Number(value))) return false
      ppcWasmJitCorePaused = value
      resetPpcWasmJitTiming()
      return true
    },
    fastForward(enabled) {
      if (!enabled) resetRate()
    },
    signal: () => Atomics.load(frame, 0),
    async nextFrame(signal) {
      const wait = Atomics.waitAsync(frame, 0, signal, 40)
      if (wait.async) await wait.value
    },
  })
}

const selectorState = '/private-selector.sav'

async function saveSelector() {
  // The core writes the whole file on the CPU thread. Keep it inside this
  // worker's volatile FS and wait for a stable size before accepting input.
  if (!api.saveStateFile(selectorState)) throw Error('Could not capture the multiplayer menu.')
  const fs = moduleInstance.FS
  let size = 0, stable = 0
  for (let i = 0; i < 100; i++) {
    await waitRumble(100)
    if (!fs.analyzePath(selectorState).exists) continue
    const next = fs.stat(selectorState).size
    if (next > 0 && size === next) {
      if (++stable >= 3) return
    } else stable = 0
    size = next
  }
  throw Error('The multiplayer menu checkpoint did not finish.')
}
