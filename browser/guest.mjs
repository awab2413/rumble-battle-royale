import { joinRoom, readInvite } from './net/rooms.js'
import { $, enter, loading, notice, paint, showError, soundState } from './interface.mjs'
import { bindMenu } from './menu/inputs.mjs'

// Shared entry for local links, downloaded invites and temporary guest pages.
// This module and its bundle are independent of the host's game loader.
function guest() {
  const url = new URL(location.href)
  if (window.rumbleInvite) url.hash = window.rumbleInvite
  const invite = readInvite(url)
  $('file').remove()
  $('choose').hidden = false
  $('note').textContent = invite?.transport === 'peer' ?
    'No game file needed. PeerJS connects you to the host. Direct players may see each other’s network addresses.' :
    'Use a controller, keyboard or touch. No game file needed.'
  if (!invite) return showError('Ask the host for the complete private invite.', false)
  $('choose').onclick = async () => {
    const video = $('watch')
    let session, seat, route = '', latest, ready = false, delay
    const showLink = () => {
      $('stats').textContent = [route === 'direct' ? 'Direct' : 'Fallback', delay == null ? '' : delay + ' ms'].filter(Boolean).join('\n')
    }
    function update() {
      if (ready && latest) paint(latest)
    }
    async function sound() {
      if (route !== 'direct') return notice('Sound is available over a direct connection.')
      video.muted = !video.muted
      try { if (!video.muted) await video.play() }
      catch { video.muted = true; notice('This browser blocked game audio.') }
      soundState(!video.muted)
    }
    loading('Joining game…', 22)
    try {
      session = await joinRoom({
        invite, video, canvas: $('screen'), reconnect: true,
        iceServers: invite.transport === 'socket' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) ? [] : undefined,
        onSeat(number) {
          seat = number
          if (!ready) loading('Joining as P' + (seat + 1) + '…', 62)
        },
        onReconnect(attempt) {
          if (attempt) {
            route = ''
            delay = null
            soundState(false)
            $('stats').textContent = 'Rejoining'
            notice('Connection lost. Rejoining as P' + (seat + 1) + '…', 0)
          } else {
            layout()
            notice('Rejoined as P' + (seat + 1) + '.')
          }
        },
        onState(state) { latest = state; update() },
        onStatus(message) { if (!ready) $('note').textContent = message },
        onRoute(next) {
          const changingRoute = route !== '' && route !== next
          route = next
          if (route !== 'direct') { video.muted = true; soundState(false) }
          showLink()
          if (ready) notice(route === 'relay' ? 'Fallback video · No sound' : changingRoute ? 'Direct connection' : '')
        },
        onLatency(ms) { delay = Math.round(ms); showLink() },
        onClose(reason) { showError(reason || 'The host closed this room.') },
      })
      enter({ seat, onMask: mask => session.send(mask), sound })
      bindMenu(event => session.menu(event))
      // Ask for the tall version of this guest's own menu only. A tablet
      // rotation must not resize the shared game or another player's menu.
      const narrow = matchMedia('(max-aspect-ratio: 4/5) and (min-height: 545px) and (max-width: 660px)')
      const layout = () => session.menu({ kind: 'layout', tall: narrow.matches })
      narrow.addEventListener('change', layout)
      window.addEventListener('pagehide', () => narrow.removeEventListener('change', layout), { once: true })
      layout()
      ready = true
      update()
      if (route) showLink()
      else notice('Connecting to the host’s screen…')
    } catch (error) {
      session?.close()
      showError(error.message)
    }
  }
}

guest()
