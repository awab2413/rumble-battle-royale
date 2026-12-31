import { EmulatorHost } from './src/core-host.js'
import { AudioController } from './src/audio.js'
import { $, drawPlate, enter, loading, notice, paint, showError, soundState } from './interface.mjs'
import { hosting } from './hosting.mjs'
import { teamMenus } from './menu/host.mjs'
import { battleGauges } from './menu/gauges.mjs'
import { rumbleDigest, rumbleWad } from './bootstrap/us1.mjs'

function createHost(canvas, onStatus) {
  // Upstream reads its configuration from the URL when constructing the host.
  const original = location.href
  const url = new URL(original)
  url.search = '?video=wgpu&wgpuvisual=0&wgpudiagquiet=1&wgpustatecache=1&wgpuubocache=1&wgpuuniformfast=1&jitwarmup=60&forcejit=1&jittier=mixed'
  history.replaceState(null, '', url)
  try {
    const host = new EmulatorHost({ canvas, onStatus })
    return host
  } finally { history.replaceState(null, '', original) }
}

// Keep the speaker toggle independent of the optional direct WebRTC feed.
// Only samples mixed by the user's running game are connected here.
function localAudio(host) {
  const audio = new AudioController()
  const effects = new Map(), menuFeeds = new Map(), voices = new Map()
  audio.requestedTransport = 'worklet'
  audio.setTransportBridge(config => host.configureAudioWorklet(config))
  audio.setSource(n => host.mixAudio(n))
  let speakers, game, feed, opening, streaming = false, hearing = false, inMenu = false
  async function initialize() {
    await audio.ensureContext()
    if (!audio.gain) throw Error('Game audio is unavailable.')
    const ctx = audio.context
    speakers = ctx.createGain()
    speakers.gain.value = 0
    game = ctx.createGain()
    game.gain.value = Number(!inMenu)
    audio.gain.disconnect(ctx.destination)
    audio.gain.connect(game).connect(speakers).connect(ctx.destination)
  }
  async function sync() {
    const wanted = hearing || streaming
    if (wanted) {
      opening ??= initialize()
      await opening
      await audio.context.resume()
    }
    if (audio.muted === wanted) {
      host.setAudioMuted(!wanted)
      await audio.setMuted(!wanted)
    }
    if (speakers) speakers.gain.value = Number(hearing)
    soundState(hearing)
  }
  return {
    // The host hears their own menu selections. Hide the automatic
    // controller activity and fades that run under the line-up screen.
    menu(visible) {
      if (visible === inMenu) return
      inMenu = visible
      if (game) game.gain.setTargetAtTime(Number(!inMenu), audio.context.currentTime, .012)
    },
    menuTrack(seat) {
      if (!streaming || !audio.context) return
      if (!menuFeeds.has(seat)) menuFeeds.set(seat, audio.context.createMediaStreamDestination())
      return menuFeeds.get(seat).stream.getAudioTracks()[0]
    },
    effect(seat, kind, effect) {
      const output = seat ? menuFeeds.get(seat) : hearing && speakers
      if (!output || !effect || audio.context?.state !== 'running') return
      const ctx = audio.context
      if (!effects.has(kind)) {
        const buffer = ctx.createBuffer(1, effect.samples.length, effect.rate)
        buffer.copyToChannel(effect.samples, 0)
        effects.set(kind, buffer)
      }
      const source = ctx.createBufferSource()
      source.buffer = effects.get(kind)
      const last = voices.get(seat)
      if (last) last.stop()
      source.connect(output)
      voices.set(seat, source)
      source.onended = () => {
        source.disconnect()
        if (voices.get(seat) === source) voices.delete(seat)
      }
      source.start()
    },
    async toggle() {
      hearing = !hearing
      try { await sync() }
      catch {
        hearing = false
        notice('Game audio could not start.')
      }
    },
    async track(enabled) {
      streaming = enabled
      try {
        await sync()
        if (!enabled) return
        if (!feed) {
          feed = audio.context.createMediaStreamDestination()
          game.connect(feed)
        }
        return feed.stream.getAudioTracks()[0]
      } catch {
        streaming = false
        notice('The room will use video only.')
      }
    },
    close() {
      audio.stopPump()
      audio.context?.close().catch(() => {})
    },
  }
}

function macHost(worker) {
  return {
    configureAudioWorklet({ enabled, sab }) {
      worker.postMessage({ type: 'worklet', sab: enabled ? sab : null })
      return enabled
    },
    setAudioMuted(muted) { worker.postMessage({ type: 'audio', muted }) },
    mixAudio() { return { available: false } },
  }
}

export async function start(input, classic = false, hd = false) {
  if (!crossOriginIsolated || (!hd && typeof Atomics.waitAsync !== 'function')) {
    throw Error('Open the isolated game page in current desktop Chrome. The host needs WebAssembly threads.')
  }
  if (!hd && !await navigator.gpu?.requestAdapter()) {
    throw Error('Hosting needs WebGPU. Use desktop Chrome with graphics acceleration turned on.')
  }
  const file = await input.arrayBuffer()
  if (await rumbleDigest(file) !== rumbleWad) {
    throw Error('This .wad does not match the tested US release of Pokémon Rumble.')
  }
  const teamMode = !classic && new URL(location.href).searchParams.get('mode') !== 'quick'
  let reason, worker, timeout, room, art, menus, gauges, ready = false, failed = false
  const canvas = $('screen')
  if (hd) worker = new Worker('./mac-player.mjs', { type: 'module' })
  const host = hd ? macHost(worker) : createHost(canvas, message => { if (message.includes('fallback:')) reason = message })
  const audio = localAudio(host)
  const pad = (seat, mask) => {
    if (!menus?.pad(seat, mask)) worker.postMessage({ type: 'rumble-pad', seat, mask })
  }
  // The title and options can be used before the first selector checkpoint.
  // Replay the latest settings once the game is listening for controls.
  let listening = false
  const pending = new Map()
  const control = (action, args = {}) => {
    if (!listening && (action === 'cadence' || action === 'guests')) {
      pending.set(action, args)
      return
    }
    if (action === 'setup') menus?.reset()
    worker.postMessage({ type: 'rumble-control', action, ...args })
  }
  const show = status => {
    if (teamMode) audio.menu(!!status.menus)
    paint(status, gauges)
    room?.update(status)
  }
  const fail = error => {
    if (failed) return
    failed = true
    clearTimeout(timeout)
    menus?.close()
    room?.close()
    audio.close()
    worker?.terminate()
    showError(error)
  }

  function handle({ data }) {
    if (failed || data?.type !== 'rumble') return
    if (data.error) return fail(data.error)
    if (!ready && data.progress === 'retry') loading('Retrying the Mac game…', 36)
    if (data.declined) menus?.declined(data.declined)
    if (data.art) {
      if (teamMode) art = data.art
      else drawPlate(data.art)
      loading('Opening the game…', 49)
    }
    if (!ready && data.progress === 'scripts') loading('Starting battle mode…', 63)
    if (!ready && data.progress === 'roster') loading('Preparing ' + data.count + ' Pokémon…', 76)
    if (!ready && data.progress === 'selector') loading('Opening the selector…', 93)
    if (data.progress === 'return') $('transition').hidden = false
    if (data.status || (classic && data.samples > 0)) clearTimeout(timeout)
    if (!ready && (teamMode ? data.skin : classic ? data.samples > 0 : data.status)) {
      ready = true
      enter({ onMask: mask => pad(0, mask), control, sound: audio.toggle, classic })
      if (teamMode) {
        try {
          menus = teamMenus({
            resources: { ...data, art }, audio, control, onState: show,
            refresh: () => room?.refresh(),
            onPlay(directions) {
              $('transition').hidden = true
              directions.forEach((mask, seat) => { if (mask) pad(seat, mask) })
            },
          })
          gauges = battleGauges($('gaugeArt'), menus.graphics, $('waveArt'))
          art = null
        } catch (error) { return fail(error.message) }
      }
      if (!classic) room = hosting({ canvas, track: audio.track, control, pad, menus, preferH264: hd })
    }
    if (data.status) {
      if (!listening) {
        listening = true
        for (const [action, args] of pending) control(action, args)
        pending.clear()
      }
      if (menus) menus.status(data.status)
      else show(data.status)
    }
    if (data.samples && data.speed > 0 && data.speed < 250) {
      const text = data.speed + '% speed'
      const rate = data.fps > 0 && data.fps <= 72 ? data.fps + ' fps\n' : ''
      $('stats').textContent = menus?.active || !$('setup').hidden ? '' : rate + text
      $('stats').title = data.updates >= 0 ? data.updates + ' game updates per second · ' + text : text
    }
  }

  loading('Starting the engine…', 19)
  $('note').textContent = 'Keep this tab in front while the game starts.'
  timeout = setTimeout(() => fail('The game took too long to start. Reload and try again.'), 155000)
  try {
    if (hd) {
      canvas.width = 1920
      canvas.height = 1080
      const offscreen = canvas.transferControlToOffscreen()
      worker.addEventListener('error', event => fail(event.message || 'The HD picture stopped.'))
      worker.addEventListener('message', handle)
      worker.postMessage({ type: 'start', file, canvas: offscreen,
        mode: classic ? 'classic' : teamMode ? 'teams' : 'quick' }, [file, offscreen])
      loading('Starting the Mac game…', 36)
      return
    }
    if (!await host.adapterAvailable()) throw Error('The WebAssembly runtime is missing. Rebuild the browser files.')
    const fileName = classic ? 'WPSE-Classic.wad' : teamMode ? 'WPSE-Teams.wad' : 'WPSE.wad'
    const game = await host.mountFile(new File([input], fileName))
    worker = host.adapter?.worker
    if (host.mode !== 'dolphin' || !game.coreBoot?.accepted) {
      throw Error(reason || game.coreStatus || 'The WiiWare launch failed.')
    }
    worker.addEventListener('error', event => fail(event.message || 'The game worker stopped.'))
    worker.addEventListener('message', handle)
    loading('Reading the WiiWare game…', 36)
    // BootDisc already runs and presents in this worker. Avoid a second
    // requestAnimationFrame loop on the page just to poll the same counters.
    host.setAudioMuted(true)
    if (!host.canvasOwnedByAdapter) {
      host.adapter.start = () => {}
      host.start()
    }
  } catch (error) { fail(error.message) }
}
