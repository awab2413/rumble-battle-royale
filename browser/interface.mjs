import { bindControls } from './controls/index.mjs'

export const $ = id => document.getElementById(id)
const main = document.querySelector('main')
const options = [...document.querySelectorAll('.option')]
const color = i => 'var(--p' + (i + 1) + ')'
const keyboard = {
  menu: [['↑↓', 'Select', 3], ['J', 'Confirm', 256], ['K', 'Back', 512]],
  team: [['Arrows', 'Select', 15], ['J', 'Edit', 256], ['K', 'Back', 512], ['R', 'Random', 128], ['Enter', 'Ready', 16]],
  loading: [],
  result: [['J', 'Next round', 256]],
  list: [['Arrows', 'Browse', 15], ['J', 'Pick', 256], ['K', 'Back', 512], ['Shift', 'Previous', 1024], ['Space', 'Next', 2048]],
  setup: [['↑↓', 'Row', 3], ['←→', 'Change', 12], ['J', 'Confirm', 256]],
  classic: [['WASD', 'Move', 15], ['J', '2', 256], ['K', '1', 512], ['Enter', '+', 16]],
  pick: [['↑↓', 'Browse', 3], ['J', 'Pick', 256], ['K', 'Undo', 512], ['Enter', 'Start', 16]],
  fight: [['WASD', 'Move', 15], ['J', '2', 256], ['K', '1', 512], ['Space', 'Protect', 2048], ['Shift', 'Sprint', 1024]],
}
let controller, me = 0, controls, messageTimer, lastKeys, lastMask = 0, toolsTimer
const part = (tag, text) => {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  return node
}

export function notice(text, ms = 3800) {
  clearTimeout(messageTimer)
  $('notice').hidden = !text
  $('notice').textContent = text
  if (text && ms) messageTimer = setTimeout(() => notice(''), ms)
}

export function loading(label, percent) {
  $('choose').disabled = true
  $('choose').textContent = label
  $('loader').hidden = false
  $('loader').style.setProperty('--progress', percent + '%')
  $('error').textContent = ''
}

export function showError(reason, retry = true) {
  controller?.dispose()
  main.hidden = true
  $('lobby').hidden = false
  $('loader').hidden = true
  $('choose').hidden = true
  $('alternative').hidden = !retry
  $('alternative').onclick = () => location.reload()
  $('note').textContent = ''
  $('error').textContent = String(reason)
}

export function soundState(enabled) {
  const label = enabled ? 'Mute sound' : 'Turn on sound'
  $('sound').setAttribute('aria-pressed', String(enabled))
  $('sound').setAttribute('aria-label', label)
  $('sound').title = label
}

async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await main.requestFullscreen()
  } catch { notice('Fullscreen is unavailable in this browser.') }
}

function activeMask(mask) {
  lastMask = mask
  for (const key of $('keys').querySelectorAll('kbd')) {
    key.classList.toggle('down', !!(mask & Number(key.dataset.mask)))
  }
  $('random').querySelector('kbd').classList.toggle('down', !!(mask & 128))
}

function setKeys(name, moves) {
  const signature = moves ? name + ':' + moves.join('|') : name
  if (signature === lastKeys) return
  lastKeys = signature
  main.classList.toggle('playing', name === 'fight' || name === 'classic')
  $('keys').replaceChildren()
  for (const [key, label, mask] of keyboard[name]) {
    if (me && label === 'Start') continue
    const row = part('span'), kbd = part('kbd', key)
    kbd.dataset.mask = mask
    if (moves && (mask === 256 || mask === 512)) {
      const move = moves[mask === 256 ? 0 : 1]
      if (!move || /^-+$/.test(move)) continue
      row.className = 'attack'
      row.title = key + ' / ' + label + '   ' + move
      kbd.dataset.button = label
      row.append(kbd, part('b', move))
    } else row.append(kbd, !me && label === 'Ready' ? 'Start' : label)
    $('keys').append(row)
  }
  activeMask(lastMask)
}

function setTouch(value) {
  $('touch').hidden = !value
  $('toggleTouch').textContent = (value ? 'Hide' : 'Show') + ' touch controls'
}

function touchLabels(screen) {
  if (main.dataset.controls === screen) return
  main.dataset.controls = screen
  const buttons = $('touch').querySelectorAll('.rc-actions button')
  const text = screen === 'fight' ? ['Guard', 'Run', '1', '2'] :
    screen === 'result' ? ['', '', '', 'OK'] :
    screen === 'list' ? ['Next', 'Prev', 'Back', 'Pick'] :
    screen === 'team' ? ['Next', 'Prev', 'Back', 'Edit'] : ['Next', 'Prev', 'Back', 'OK']
  buttons.forEach((button, i) => {
    button.textContent = text[i]
    button.setAttribute('aria-label', screen === 'fight' ?
      ['Guard or Protect', 'Hold to sprint', 'Use move 1', 'Use move 2'][i] : text[i])
  })
  const start = $('touch').querySelector('.rc-start')
  if (start) {
    start.textContent = me && screen === 'team' ? 'Ready' : '+'
    start.setAttribute('aria-label', me && screen === 'team' ? 'Ready' : 'Start')
  }
}

export function openDialog(dialog) {
  controller?.release()
  dialog.showModal()
}

export function enter({ seat = 0, onMask, control, sound, classic = false }) {
  me = seat
  controls = control
  $('choose').blur()
  $('lobby').hidden = true
  main.hidden = false
  $('seat').textContent = $('mySeat').textContent = 'P' + (seat + 1)
  $('mySeat').style.setProperty('--tint', color(seat))
  $('seat').style.setProperty('--tint', color(seat))
  $('room').hidden = !!seat || classic
  $('picture').hidden = !!seat || classic
  $('cadence').onchange = () => controls?.('cadence', { mode: $('cadence').value })
  for (const button of $('setup').querySelectorAll('button')) button.disabled = !!seat
  $('select').hidden = !!seat
  controller?.dispose()
  setTouch(matchMedia('(pointer:coarse)').matches)
  controller = bindControls({
    touchRoot: $('touch'),
    onMask(mask) {
      activeMask(mask)
      const dialog = document.querySelector('dialog[open]')
      if (dialog) dialog.dispatchEvent(new CustomEvent('rumble-pad', { detail: mask }))
      onMask(dialog ? 0 : mask)
    },
    onFullscreen: fullscreen,
  })
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.onclose = () => { controller.release(); document.activeElement?.blur() }
  }
  $('help').onclick = () => openDialog($('guide'))
  $('toggleTouch').onclick = () => { setTouch($('touch').hidden); $('guide').close() }
  $('random').onclick = () => controller.press(128)
  $('reset').onclick = () => { controller.release(); controls?.('setup') }
  $('fullscreen').onclick = fullscreen
  $('sound').onclick = sound
  $('sound').disabled = !sound
  $('select').onclick = () => controls?.('choose')
  for (const node of document.querySelectorAll('[data-row]')) {
    node.onclick = () => controls?.('configure', { row: +node.dataset.row, dir: +node.dataset.dir })
  }
  main.addEventListener('click', event => event.target.closest('button')?.blur())
  main.onpointermove = event => {
    const topEdge = document.fullscreenElement === main && event.clientY < 72
    if ((!main.classList.contains('playing') && !topEdge) || !$('touch').hidden) return
    main.classList.add('show-tools')
    clearTimeout(toolsTimer)
    toolsTimer = setTimeout(() => main.classList.remove('show-tools'), 1600)
  }
  setKeys(classic ? 'classic' : 'setup')
}

// Composite the same title textures as the desktop mode. Only the local host
// receives these decoded pixels from its own worker.
export function drawPlate({ title_back, logo_fore, logo_mask }) {
  const layer = ({ width, height, pixels }) => {
    const c = document.createElement('canvas')
    c.width = width; c.height = height
    c.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0)
    return c
  }
  const title = layer(logo_fore)
  const ctx = title.getContext('2d')
  ctx.globalCompositeOperation = 'destination-in'
  ctx.drawImage(layer(logo_mask), 0, 0)
  const plate = $('plate').getContext('2d')
  plate.drawImage(layer(title_back), 0, 0, 1920, 1080)
  plate.drawImage(title, 636, 62, 648, 315)
  $('plate').hidden = false
  $('setupTitle').hidden = true
}

function setup(status) {
  const { focus, lives, cpus, guests, alert } = status
  options.forEach((option, i) => option.classList.toggle('focused', focus === i))
  for (const arrow of options[1].querySelectorAll('button')) arrow.disabled = !!me || guests === 14
  $('lives').textContent = lives + ' Pokémon'
  $('cpus').textContent = cpus ? cpus + (cpus === 1 ? ' CPU' : ' CPUs') : 'Friends only'
  $('hint').classList.toggle('warn', !!alert)
  $('hint').textContent = alert || (me ? 'P1 is setting up the battle' :
    !cpus && !guests ? 'Add a CPU for solo play, or create a room for friends' :
    'P1    ↑ ↓   Select      ◀ ▶   Change      J   Confirm')
}

const picks = Array.from({ length: 4 }, (_, i) => {
  const panel = part('div'), name = part('b'), status = part('strong')
  const row = part('div'), party = part('span')
  panel.className = 'pick'
  panel.style.setProperty('--tint', color(i))
  row.append(party)
  panel.append(name, status, row)
  $('strip').append(panel)
  return { panel, name, party, row, status }
})

function fitRows() {
  for (const { panel, party, row } of picks) {
    if (panel.style.visibility === 'hidden') continue
    const width = party.offsetWidth
    if (width) party.style.transform = 'scaleX(' + Math.min(1, row.clientWidth / width) + ')'
    party.style.transformOrigin = 'left center'
    row.style.textAlign = width > row.clientWidth ? 'left' : 'center'
  }
}
new ResizeObserver(fitRows).observe($('strip'))

function tip(message, warn = false) {
  $('tip').hidden = !message
  $('tip').classList.toggle('warn', !!warn)
  textIfChanged($('tip'), message || '')
}

function textIfChanged(node, text) {
  if (node.textContent !== text) node.textContent = text
}

function selection({ players, lives, alert, guests }) {
  let refit = false
  for (let i = 0; i < 4; i++) {
    const player = players[i]
    const { panel, name, status, party } = picks[i]
    panel.style.visibility = player.enabled || player.cpu || (guests & (1 << i)) ? 'visible' : 'hidden'
    name.textContent = player.label
    panel.classList.toggle('ready', player.ready)
    status.textContent = player.rolling ? 'ROLLING…' : player.ready ? 'READY' :
      player.cpu ? 'CHOOSING' : !player.enabled ? 'JOIN' :
      'PICK ' + Math.min(lives, player.picks.length + 1) + ' / ' + lives
    const names = player.picks.map(toy => toy.name).join(' › ') || (player.enabled || player.cpu ? 'Choose Pokémon' : 'J to join')
    if (party.textContent !== names) { party.textContent = names; refit = true }
  }
  if (refit) fitRows()
  const joined = players.filter(p => p.enabled || p.cpu)
  const ready = joined.length > 1 && joined.every(p => p.ready)
  tip(alert || (ready ? (me ? 'Ready! Waiting for P1 to start' : 'Enter   Start battle        R   Reroll        K   Undo') :
    'J   Join / Pick        R   Random party        K   Undo'), !!alert)
}

const meters = Array.from({ length: 4 }, (_, i) => {
  const panel = part('div'), player = part('b'), squares = part('small'), name = part('span')
  panel.className = 'meter'
  panel.style.setProperty('--tint', color(i))
  player.append(name, squares)
  const gauges = part('div'), message = part('strong')
  gauges.className = 'gauges'
  const bar = () => {
    const label = part('span'), track = part('div'), fill = part('i')
    track.append(fill)
    gauges.append(label, track)
    return { label, fill }
  }
  const guard = bar(), sprint = bar()
  panel.append(player, gauges, message)
  $('meters').append(panel)
  return { panel, name, squares, guard, sprint, message, gauges }
})

let gaugeKey = ''
function gaugesFor(state, draw) {
  const { players, lives, joined, started, active, clock, coop } = state
  // Movement and numerical HP updates arrive independently of the meters.
  // Don't invalidate the overlay or rebuild hidden text on every such tick.
  const signature = [joined, lives, started, active, clock?.expired, clock?.overtime, coop?.wave, coop?.between, coop?.hp, coop?.maxHp,
    ...players.map(p => [p.label, p.left, p.alive, p.swapping, p.shield, p.cooldown, p.locked,
      p.guard?.title, p.sprinting, p.energy, p.activeToy?.name, p.activeToy?.moves, p.picks[0]?.name])].join('|')
  if (signature === gaugeKey) return
  gaugeKey = signature
  let n = 0, alive = 0
  players.forEach((player, i) => {
    const { panel, name, squares, guard, sprint, message, gauges } = meters[i]
    panel.hidden = !(joined & (1 << i))
    if (panel.hidden) return
    n++
    if (player.left) alive++
    textIfChanged(name, player.label)
    if (squares.childElementCount !== lives) squares.replaceChildren(...Array.from({length:lives}, () => part('i')))
    for (let l = 0; l < lives; l++) squares.children[l].classList.toggle('left', l < player.left)
    const label = !player.left ? 'OUT' : !player.alive ? 'NEXT UP' : player.swapping ? player.activeToy?.name : ''
    message.hidden = !label
    gauges.hidden = !!label
    panel.classList.toggle('out', !player.left)
    textIfChanged(message, label || '')
    if (label) return
    const { shield, cooldown, locked, sprinting, energy } = player
    const cue = player.guard
    textIfChanged(guard.label, cue ? cue.title.toUpperCase() :
      shield ? 'SHIELD' : cooldown ? 'GUARD ' + Math.ceil(cooldown / 60) : 'GUARD')
    guard.label.style.color = cue?.open ? '#ff9072' : cue?.gold ? 'var(--accent)' : ''
    guard.fill.classList.toggle('gold', cue?.gold ?? !!shield)
    guard.fill.classList.toggle('empty', !!cue?.open)
    const fraction = cue?.fraction ?? (shield ? shield / 60 : 1 - cooldown / 300)
    guard.fill.style.transform = 'scaleX(' + fraction + ')'
    textIfChanged(sprint.label, locked ? 'REFILL' : 'SPRINT')
    sprint.fill.classList.toggle('gold', sprinting)
    sprint.fill.classList.toggle('empty', locked)
    sprint.fill.style.transform = 'scaleX(' + (energy / 180) + ')'
  })
  $('meters').style.setProperty('--width', n * 24.8 + '%')
  // The champion's camera pauses play, even in a solo run. Hide the HUD
  // for the whole shot. Only the native result window ends the battle.
  const result = started && !active && (!!coop || alive <= 1 || clock?.expired)
  $('objective').hidden = !coop || !started || !active || (coop.final && !coop.remaining)
  if (coop && started && active) {
    const boss = coop.final && coop.hp > 0
    const label = boss ? coop.boss : coop.final ? 'Finish the rivals!' :
      coop.between ? 'Wave ' + coop.wave + ' clear!' : 'Wave ' + coop.wave + ' / 3'
    textIfChanged($('waveText'), label)
    $('bossTrack').hidden = !boss
    if (boss) $('bossTrack').firstElementChild.style.transform = 'scaleX(' + coop.hp / coop.maxHp + ')'
    $('objective').setAttribute('aria-label', label + (boss ? '  ' + coop.hp + ' / ' + coop.maxHp + ' HP' : ''))
    $('waveArt').hidden = !draw
  }
  const next = me ? 'Waiting for P1' : 'J   Next round'
  tip(result && !state.custom ? (clock?.expired ? 'Time’s up!     ' : '') + next : '')
  $('battleBar').hidden = !started || result
  $('meters').hidden = !started || result
  $('gaugeArt').hidden = !draw
  if (started && !result) {
    if (draw) draw(state)
    if (clock?.overtime && !main.classList.contains('overtime')) {
      main.classList.add('overtime')
      notice(state.rivals ? 'Overtime!   Defeat all remaining rivals.' :
        'Overtime!   Most lives wins. HP breaks ties.', 2500)
    }
  }
}

// On a portrait phone the four in-game columns can be hard to read.
// Repeat only this seat's highlighted toy and two original attacks at text size.
function handheld({ phase, players, lives }) {
  const player = players[me]
  $('handheld').hidden = phase === 0
  if (!phase) return
  const toy = player.activeToy || (!player.ready && player.highlight) || player.picks[0]
  textIfChanged($('myToy'), toy?.name || (player.rolling ? 'Choosing…' : 'Tap 2 to join'))
  textIfChanged($('myPower'), toy ? phase === 4 ?
    toy.hp + ' / ' + toy.maxHp + ' HP' : 'Power ' + toy.power : '')
  $('myMoves').hidden = !toy
  textIfChanged($('move2'), toy?.moves[0] || '—')
  textIfChanged($('move1'), toy?.moves[1] || '—')
  const party = player.picks.map(t => t.name).join('  ›  ')
  textIfChanged($('myParty'), phase === 4 ? (player.left ? player.left + ' / ' + lives + ' remaining' : 'Out') :
    party || (player.enabled ? 'Tap 2 to pick or Roll for a random party' : 'Roll to join with a random party'))
}

export function paint(status, draw) {
  const screen = status?.menus?.[me]
  $('guardHelp').hidden = !(screen || status?.custom)
  if (screen || status?.phase !== 4) {
    gaugeKey = ''
    $('objective').hidden = true
  }
  if ($('findToy').hidden !== (screen !== 'picker')) {
    $('findToy').value = ''
    $('findToy').hidden = screen !== 'picker'
  }
  main.classList.toggle('in-menu', !!screen)
  main.classList.toggle('tall', !!(screen && (status.tall & (1 << me))))
  $('menuPad').hidden = !screen
  $('menuCanvas').hidden = !!me || !screen
  if (screen) {
    main.classList.remove('overtime')
    for (const id of ['setup', 'strip', 'random', 'battleBar', 'meters', 'tip', 'handheld', 'transition']) $(id).hidden = true
    $('reset').hidden = !!me || !['loading', 'result'].includes(screen)
    const keys = screen === 'result' ? (me ? 'loading' : 'result') : screen === 'team' || screen === 'loading' ? screen :
      ['picker', 'moves'].includes(screen) ? 'list' : screen === 'rules' ? 'setup' : 'menu'
    setKeys(keys)
    touchLabels(keys)
    if (!me) $('stats').textContent = ''
    return
  }
  if (!Array.isArray(status?.players) || status.players.length !== 4) return
  const { phase } = status
  $('transition').hidden = true
  $('setup').hidden = phase !== 0
  $('strip').hidden = phase !== 1
  $('random').hidden = phase !== 1
  $('reset').hidden = !!me || phase === 0
  if (phase !== 4) $('battleBar').hidden = true
  $('meters').hidden = phase !== 4
  const actor = status.players[me]
  const toy = actor.activeToy || actor.picks[0]
  setKeys(phase === 0 ? 'setup' : phase === 1 ? 'pick' : 'fight', phase === 4 ? toy?.moves : null)
  touchLabels(phase === 0 ? 'setup' : phase === 1 ? 'pick' : 'fight')
  if (phase === 0 && !me) $('stats').textContent = ''
  handheld(status)
  if (phase === 1) selection(status)
  else if (phase === 4) gaugesFor(status, draw)
  else {
    tip('')
    if (phase === 0) setup(status)
  }
}
