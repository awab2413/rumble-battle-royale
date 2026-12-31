import { createRoom } from './net/rooms.js'
import { $, notice, openDialog } from './interface.mjs'
import { guestLink } from './share.mjs'

const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
const fileHint = 'Send the invite file to your friends. Have them open it in Chrome and choose Join game.'
const peerNotice = 'PeerJS handles the connection. Direct play may reveal your IP address to other players. Some networks block it.'
const socketNotice = 'Anyone with the full link can join. Players may see your IP address. Relay video is silent.'
const linkNotice = 'Create link puts only the guest page on a temporary Cloudflare URL. Direct play may reveal your IP address to other players.'
const filename = 'Rumble-private-invite.html'

async function makeFile(url) {
  const fragment = new URL(url).hash
  if (!/^#room=[a-f0-9]{32}&key=[a-f0-9]{32}&transport=peer$/.test(fragment)) {
    throw Error('The invite format changed.')
  }
  const response = await fetch('./guest-template.html', { cache: 'no-store' })
  const template = await response.text()
  if (!response.ok || template.split('__ROOM_FRAGMENT__').length !== 2) {
    throw Error('Guest template unavailable. Rebuild the browser files.')
  }
  return new Blob([template.replace('__ROOM_FRAGMENT__', fragment)], { type: 'text/html;charset=utf-8' })
}

function download(data) {
  const anchor = document.createElement('a')
  anchor.download = filename
  anchor.href = URL.createObjectURL(data)
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000)
}

export function hosting({ canvas, track, control, pad, menus, preferH264 }) {
  let room, latest, connected = [], busy = false, portable, epoch = 0
  let sameDevice = false, canShare = false
  const network = $('network')
  const share = $('shareLink')
  const temporary = guestLink({
    fetch: window.fetch.bind(window),
    onLost() {
      if (!room || !portable) return
      showFile('The link closed. Create a new one or send the invite file.')
      notice('The invite link closed. Players in the room can keep playing.')
    },
  })
  const closeLink = () => temporary.close()
  window.addEventListener('pagehide', closeLink)
  function showFile(message) {
    $('link').hidden = true
    $('link').value = ''
    share.hidden = !canShare
    share.disabled = false
    share.textContent = 'Create link'
    $('roomState').textContent = message || (canShare ?
      'Create a link to send to your friends, or send them an invite file to open in Chrome.' : fileHint)
    $('privacy').textContent = canShare ? linkNotice : peerNotice
  }
  function clear() {
    closeLink()
    share.hidden = true
    $('room').textContent = $('networkTitle').textContent = 'Invite Friends'
    $('roomActions').hidden = false
    $('invite').hidden = $('members').hidden = true
    $('openLocal').hidden = !sameDevice
    $('roomState').textContent = local ? 'Invite up to three friends to play online.' :
      'Create a private link for up to three friends.'
    $('privacy').textContent = local ? 'Keep your invite private. ' + peerNotice : socketNotice
    $('link').value = ''
    $('copy').textContent = 'Copy invite'
    if (busy || room) void track?.(false)
    room = portable = null
    connected = []
    busy = false
    $('openLocal').disabled = $('openOnline').disabled = false
    $('room').classList.remove('pending')
  }
  function seats() {
    if (!room) return
    $('members').hidden = false
    const labels = ['P1 · You']
    for (let i = 1; i < 4; i++) {
      const player = connected.find(p => p.seat === i)
      const routes = { direct: 'Direct', relay: 'Fallback', rejoining: 'Rejoining' }
      labels.push('P' + (i + 1) + ' · ' + (player ? routes[player.route] :
        latest?.mask & (1 << i) ? 'CPU' : latest?.blocked & (1 << i) ? 'Closed' : 'Open'))
    }
    $('members').textContent = labels.join('     ')
    $('room').textContent = 'Room · ' + (connected.length + 1) + '/4'
  }
  async function create(online) {
    if (room || busy) return
    busy = true
    const attempt = ++epoch
    $('openLocal').disabled = $('openOnline').disabled = true
    $('room').classList.add('pending')
    $('roomState').textContent = 'Opening room…'
    const useFile = local && online
    let pending
    try {
      const audioTrack = await track?.(true)
      if (attempt !== epoch) return
      pending = await createRoom({
        canvas, audioTrack, preferH264, transport: useFile ? 'peer' : local ? 'socket' : 'auto',
        iceServers: local && !online ? [] : undefined,
        blockedMask: latest?.blocked ?? latest?.mask ?? 0,
        onPad: pad,
        sourceForSeat: menus?.sourceForSeat,
        onMenu: menus?.point,
        onSeats(mask, players) {
          if (attempt !== epoch) return
          const joined = players.find(p => !connected.some(old => old.seat === p.seat))
          const left = connected.find(p => !players.some(next => next.seat === p.seat))
          const changed = players.find(p => connected.some(old => old.seat === p.seat &&
            (old.route === 'rejoining') !== (p.route === 'rejoining')))
          connected = players
          control('guests', { mask })
          menus?.guests(mask, players.filter(p => p.route === 'rejoining').map(p => p.seat))
          seats()
          if (joined) notice('P' + (joined.seat + 1) + ' joined')
          else if (left) notice('P' + (left.seat + 1) + ' disconnected')
          else if (changed) notice('P' + (changed.seat + 1) +
            (changed.route === 'rejoining' ? ' lost connection. Holding their spot…' : ' rejoined'))
        },
        onStatus(text) { if (attempt === epoch && busy) $('roomState').textContent = text },
        onClose(reason) {
          if (attempt !== epoch) return
          epoch++
          clear()
          control('guests', { mask: 0 })
          menus?.guests(0)
          notice(reason || 'Room closed.')
        },
      })
      const file = useFile ? await makeFile(pending.url) : null
      if (attempt !== epoch) return pending.close()
      room = pending
      portable = file
      $('room').classList.remove('pending')
      $('networkTitle').textContent = 'Private room'
      $('roomState').textContent = useFile ? fileHint : local ?
        'This link works on this device only. Open it in another browser tab to join.' :
        'Send the full link to your friends and keep this tab open.'
      $('privacy').textContent = (room.transport === 'peer' ? peerNotice : socketNotice) +
        ' Your game file stays on this device.'
      $('roomActions').hidden = true
      $('invite').hidden = false
      $('link').hidden = useFile
      $('link').value = useFile ? '' : room.url
      $('copy').textContent = useFile ? 'Save invite file' : 'Copy invite'
      if (useFile) showFile()
      if (latest) {
        room.setBlocked(latest.blocked ?? latest.mask)
        room.broadcast(latest)
      }
      seats()
      busy = false
    } catch (error) {
      pending?.close()
      if (attempt !== epoch) return
      epoch++
      clear()
      $('roomState').textContent = error.message
    }
  }
  $('room').onclick = () => openDialog(network)
  $('openOnline').onclick = () => create(true)
  $('openLocal').onclick = () => create(false)
  $('end').onclick = () => room?.close()
  async function copyLink(button) {
    const attempt = epoch
    const url = $('link').value
    if (!room || !url) return
    try {
      await navigator.clipboard.writeText(url)
      if (epoch !== attempt || $('link').value !== url) return
      button.textContent = 'Copied!'
      setTimeout(() => {
        if (room && attempt === epoch && $('link').value === url) button.textContent = portable ? 'Copy link' : 'Copy invite'
      }, 1600)
    } catch {
      if (epoch !== attempt || $('link').value !== url) return
      $('link').select()
      $('roomState').textContent = 'Copy the selected private link.'
    }
  }
  $('copy').onclick = () => portable ? download(portable) : copyLink($('copy'))
  share.onclick = async () => {
    if (!room || !portable || !canShare || share.disabled) return
    if ($('link').value) return copyLink(share)
    share.disabled = true
    const attempt = epoch
    $('roomState').textContent = 'Opening the guest page on Cloudflare…'
    try {
      const url = await temporary.create(room.url)
      if (!url || attempt !== epoch) return
      $('link').value = url
      $('link').hidden = false
      $('roomState').textContent = 'Send your friends the full link. Keep this tab open while you play.'
      $('privacy').textContent = 'Anyone with this link can join. Close the room to turn off the link. Your game file stays on this device.'
      share.textContent = 'Copy link'
      share.disabled = false
      if (network.open) share.focus({ preventScroll: true })
    } catch {
      if (attempt === epoch) showFile('Could not open a guest link. Try again or send an invite file.')
    }
  }
  $('link').onclick = event => event.target.select()
  clear()
  if (local) fetch('./', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(5000) }).then(res => {
    sameDevice = res.headers.get('X-Rumble-Rooms') === '1'
    canShare = res.headers.get('X-Rumble-Share') === '1'
    $('openLocal').hidden = !sameDevice
    if (portable) showFile()
  }).catch(() => {})
  return {
    refresh() { room?.refreshSources().catch(() => notice('A player needs to reconnect.')) },
    update(state) {
      const changed = !latest || state.mask !== latest.mask || state.blocked !== latest.blocked
      latest = state
      if (!room) return
      if (changed) { room.setBlocked(state.blocked ?? state.mask); seats() }
      room.broadcast(state)
    },
    close() {
      window.removeEventListener('pagehide', closeLink)
      epoch++
      room?.close()
      clear()
    },
  }
}
