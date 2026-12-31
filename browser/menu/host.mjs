import { $, notice } from '../interface.mjs'
import { Lobby } from './lobby.mjs'
import { bindMenu, hostButtons } from './inputs.mjs'
import { MenuView } from './view.mjs'
import { image, loadGraphics } from './paint.mjs'
import { gameDialogs } from './dialogs.mjs'

// A reserve toy only needs its own idle motion. Keep one bounded cache
// across all four menus. Service one request at a time, so randomizing a
// team cannot leave a queue of unseen Pokémon competing with the battle.
function reserveClips(models) {
  const clips = new Map()
  let worker, busy = false
  function close() {
    worker?.terminate()
    clips.clear()
    busy = true
  }
  function get(icon) {
    if (clips.has(icon)) {
      const clip = clips.get(icon)
      clips.delete(icon)
      clips.set(icon, clip)
      return clip
    }
    if (busy || !models?.[icon]?.motion) return
    busy = true
    try {
      if (!worker) {
        worker = new Worker(new URL('./idle-worker.mjs', import.meta.url), { type: 'module' })
        worker.onmessage = ({ data }) => {
          if (clips.size >= 12) clips.delete(clips.keys().next().value)
          clips.set(data.icon, { sheet: image(data), duration: data.duration, count: data.count, span: data.span })
          busy = false
        }
        worker.onerror = close
      }
      worker.postMessage({ icon, model: models[icon] })
    } catch { close() } // The static native portraits are always available.
  }
  return { get, close }
}

export function teamMenus({ resources, audio, control, onState, refresh, onPlay }) {
  const { models, collection, effects } = resources
  const graphics = loadGraphics(resources)
  graphics.reserves = reserveClips(models)
  const closeDialogs = gameDialogs(graphics, kind => audio.effect(0, kind, effects[kind]))
  const host = $('menuCanvas')
  const lobby = new Lobby({
    collection,
    onInvite: () => $('room').click(),
    onStart(match) {
      control('teams', { match })
      // A pending round can be cancelled from the footer.
      publish()
    },
    sound(seat, kind) { audio.effect(seat, kind, effects[kind]) },
  })
  const views = lobby.seats.map(s => {
    const target = s.i ? document.createElement('canvas') : host
    if (s.i) { target.width = 960; target.height = 720 }
    return new MenuView(target, s, graphics, models)
  })
  let active = true, closed = false, at = 0, key = '', last, declined = ''
  let started = false, reset = false, nextAt = 0
  const directions = new Uint8Array(4)

  function nextRound() {
    if (performance.now() < nextAt) return
    nextAt = performance.now() + 1200
    lobby.seats[0].cue('accept')
    control('continue')
  }

  function publish() {
    const menus = lobby.seats.map(s => lobby.result ? 'result' : lobby.loading ? 'loading' : s.screen)
    const blocked = lobby.loading ? 14 & ~lobby.guests : 0
    const mask = lobby.loading ? lobby.match.cpuMask : 0
    const tall = views.reduce((m, v, i) => v.tall ? m | (1 << i) : m, 0)
    const next = menus.join(' ') + blocked + ':' + lobby.guests + ':' + tall
    if (next === key) return
    key = next
    onState({ menus, mask, guests: lobby.guests, blocked, tall })
  }
  function draw(now, force = false) {
    if (!active || closed) return
    // A 20 Hz menu is independent of the Wii simulation. Repaint right away
    // on selection and keep remote canvases transmitting while P1 is waiting.
    if (!force && now - at < 45) return
    at = now
    for (const seat of lobby.humans) views[seat.i].draw(now)
    hostButtons(views[0])
    publish()
  }
  function tick(now) {
    if (!active || closed) return
    draw(now)
    requestAnimationFrame(tick)
  }
  function point(seat, event) {
    if (closed || (seat && !(lobby.guests & (1 << seat)))) return
    if (seat && event.kind === 'layout') {
      if (views[seat].portrait !== event.tall) {
        views[seat].portrait = event.tall
        draw(performance.now(), true)
      }
      return
    }
    if (!active) return
    if (lobby.result && !seat && event.kind === 'tap' && views[0].match(event.x, event.y)) return nextRound()
    if (lobby.loading) return
    const view = views[seat]
    const { focus, slot, index } = view.seat
    view.event(event)
    if (event.kind !== 'hover' || view.seat.focus !== focus || view.seat.index !== index || view.seat.slot !== slot) {
      draw(performance.now(), true)
    }
  }
  function pad(seat, mask) {
    if (!active || closed) return false
    // The pad only reports changes. A player can already have the stick
    // tilted at the opening bell. Never carry a menu confirmation into play.
    directions[seat] = mask & 15
    if (lobby.result) {
      if (!seat && (mask & (256 | 16))) nextRound()
      return true
    }
    if (!lobby.loading) {
      const s = lobby.seats[seat]
      const was = s.held
      s.pad(mask)
      if (mask && was !== mask) draw(performance.now(), true)
    }
    return true
  }
  bindMenu(e => point(0, e))
  tick(performance.now())
  return {
    pad, point,
    get active() { return active },
    get graphics() { return graphics },
    guests(mask, rejoining = []) {
      for (const i of rejoining) lobby.seats[i].ready = false
      for (let i = 1; i < 4; i++) if (!(mask & (1 << i))) {
        directions[i] = 0
        views[i].portrait = false
      }
      lobby.setGuests(mask)
      if (active) draw(performance.now(), true)
    },
    sourceForSeat(seat) {
      if (!active) return null
      return { canvas: views[seat].target, audioTrack: audio.menuTrack(seat) }
    },
    status(state) {
      const previous = last
      last = state
      if (state.phase === 0) {
        if (!lobby.engineReady) {
          lobby.engineReady = true
          if (lobby.guests) control('guests', { mask: lobby.guests })
        }
        if (lobby.loading && (previous?.phase || declined || reset)) {
          lobby.returnToTeams(declined, started && !reset)
          declined = ''
          started = reset = false
          key = ''
          const resume = !active
          active = true
          if (resume) tick(performance.now())
          refresh()
        }
        draw(performance.now(), true)
      } else if (state.phase === 4) {
        if (state.started) started = true
        if (lobby.result) return
        if (state.result) {
          // Keep the actual game message and arena behind the standings.
          // The same picture is used by every seat while the Wii waits.
          const frame = document.createElement('canvas')
          frame.width = $('screen').width
          frame.height = $('screen').height
          frame.getContext('2d').drawImage($('screen'), 0, 0)
          lobby.result = { ...state, frame }
          key = ''
          nextAt = 0
          active = true
          tick(performance.now())
          refresh()
          return
        }
        if (active) {
          active = false
          key = ''
          onPlay(directions)
          directions.fill(0)
          refresh()
        }
        // A vacant seat in an ongoing battle may be reclaimed. Other
        // unoccupied controller seats cannot join until the next draft.
        onState({ ...state, blocked: 14 & ~state.joined | state.mask })
      }
    },
    reset() { reset = true },
    declined(message) { declined = message; notice(message) },
    close() { closed = true; graphics.reserves.close(); closeDialogs() },
  }
}
