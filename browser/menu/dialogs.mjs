import { Painter, gold } from './paint.mjs'

const $ = id => document.getElementById(id)
const lines = (text, limit) => {
  const rows = []
  for (const word of text.trim().split(/\s+/)) {
    if (!rows.length || rows.at(-1).length + word.length >= limit) rows.push(word)
    else rows[rows.length - 1] += ' ' + word
  }
  return rows
}

// Use native dialog focus, real buttons, and the browser's clipboard /
// download gestures. Everything else uses the same layout as game options.
// The host never puts these controls or a private invite on a media track.
function windowSkin(dialog, painter, sound, draw) {
  const p = painter
  const back = dialog.querySelector('.close')
  let items = [], selected, last = 0, wasOpen = false
  function button(node, x, y, w, h, text) {
    node.style.cssText = 'left:' + (x - w / 2) / 6.4 + '%;top:' + (y - h / 2) / 4.8 +
      '%;width:' + w / 6.4 + '%;height:' + h / 4.8 + '%'
    const active = node === selected
    if (node === back) p.back(x, y, active, h)
    else p.button(text ?? node.textContent, x, y, w, h, active, node.disabled)
    if (!node.disabled) items.push(node)
  }
  function render() {
    if (!dialog.open) {
      last = 0
      wasOpen = false
      return
    }
    items = []
    p.background()
    draw(button)
    button(back, 162, 397, 59, 37)
    if (!wasOpen || !items.includes(selected) || selected === back && items.length > 1 && back.dataset.busy) {
      wasOpen = true
      selected = items[0]
      if (selected !== back) delete back.dataset.busy
      else back.dataset.busy = '1'
      selected.focus({ preventScroll: true })
      render()
    }
  }
  function point(node) {
    if (!items.includes(node) || node === selected) return
    selected = node
    sound('cursor')
    render()
  }
  function key(mask) {
    if (mask & 512) { back.click(); return }
    if (mask & (256 | 16)) { selected?.click(); return }
    if (mask & 15 && items.length) {
      const index = items.indexOf(selected) + (mask & 10 ? -1 : 1)
      const next = items[(index + items.length) % items.length]
      point(next)
      next.focus({ preventScroll: true })
    }
  }
  dialog.addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse') point(event.target)
  })
  dialog.addEventListener('focusin', event => point(event.target))
  dialog.addEventListener('click', event => {
    if (items.includes(event.target)) sound(event.target === back ? 'cancel' : 'accept')
  })
  dialog.addEventListener('keydown', event => {
    if (event.target === $('link') || event.metaKey || event.ctrlKey || event.altKey) return
    const mask = { ArrowUp: 2, ArrowDown: 1, ArrowLeft: 8, ArrowRight: 4, KeyW: 2, KeyS: 1,
      KeyA: 8, KeyD: 4, KeyJ: 256, KeyX: 256, Digit2: 256, KeyK: 512, KeyZ: 512, Digit1: 512,
      Enter: 16, NumpadEnter: 16, Space: 256 }[event.code]
    if (!mask) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat || mask < 16) key(mask)
  })
  dialog.addEventListener('rumble-pad', e => {
    const edge = e.detail & ~last
    last = e.detail
    key(edge)
  })
  const observer = new MutationObserver(render)
  observer.observe(dialog, { childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ['open', 'hidden', 'disabled'] })
  dialog.classList.add('game-dialog')
  return observer
}

function paintText(p, text, y, count, size, width, limit, color = '#fff') {
  const rows = lines(text, limit)
  if (rows.length > count) rows.push(rows.splice(count - 1).join(' '))
  const pitch = size * 1.14
  const top = y - (rows.length - 1) * pitch / 2
  rows.forEach((row, i) => p.text(row, 320, top + pitch * i, size, { font: 'copy', max: width, color }))
}

function roomDialog(p, button) {
  const active = !$('invite').hidden
  const link = active && !$('link').hidden
  const local = !$('openLocal').hidden
  p.panel($('networkTitle').textContent, 62, 516)
  p.frame('title', 130, 96, 380, 76)
  const seats = $('members').hidden ? ['You', 'Open', 'Open', 'Open'] :
    $('members').textContent.split(/\s{2,}/).map(s => s.split('·').at(-1).trim())
  seats.forEach((label, i) => {
    const x = 188 + i * 88
    p.seat(i, x, 122, 32)
    p.text(label, x, 151, 17, { font: 'title', max: 79, color: ['You', 'Direct', 'Relay'].includes(label) ? gold : '#fff' })
  })
  paintText(p, $('roomState').textContent, 208, 3, 18, 384, 49)
  if (active) {
    if (link) p.frame('title', 134, 243, 372, 32)
    const share = !$('shareLink').hidden
    const y = link ? 304 : 277
    if (share) button($('shareLink'), 185, y, 121, 32)
    button($('copy'), share ? 320 : 225, y, share ? 133 : 174, share ? 32 : 36)
    button($('end'), share ? 455 : 415, y, share ? 121 : 165, share ? 32 : 36)
  } else {
    button($('openOnline'), 320, local ? 261 : 280, 194, 36)
    if (local) button($('openLocal'), 320, 302, 194, 34)
  }
  paintText(p, $('privacy').textContent, 354, 3, 14.6, 390, 61, '#f3f7ff')
  p.text('Back', 199, 397, 16, { font: 'title', align: 'left' })
}

const rates = ['Automatic', '60 fps', '30 fps', '20 fps']
function guideDialog(p, button) {
  p.panel('Controls', 56, 528)
  const rows = [
    ['Arrows / WASD', 'Move or select'], ['J / X / 2', 'Confirm or use move 2'],
    ['K / Z / 1', 'Go back or use move 1'], ['R', 'Choose a random team'],
    ['Enter', 'Start or get ready'], ['Shift / C', 'Sprint or go back a page'],
    ['Space', 'Protect or turn the page'], ['F', 'Fullscreen'],
  ]
  p.frame('title', 125, 87, 390, 210)
  rows.forEach(([control, action], i) => {
    p.text(control, 147, 107 + i * 24, 17.5, { align: 'left', max: 122, color: gold })
    p.text(action, 282, 107 + i * 24, 18, { font: 'copy', align: 'left', max: 213 })
  })
  p.text('Gamepad   Left shoulder to sprint, right to protect.', 320, 310, 15, { font: 'copy', max: 410 })
  p.text('Gold flash? Attack or sprint out of Protect!', 320, 330, 16, { color: gold, max: 410 })
  button($('rate'), 217, 358, 187, 32, 'Frame Rate   ' + rates[$('cadence').selectedIndex])
  button($('toggleTouch'), 427, 358, 193, 32)
  p.text('Back', 199, 397, 16, { font: 'title', align: 'left' })
}

export function gameDialogs(graphics, sound) {
  const result = []
  for (const [id, draw] of [['network', roomDialog], ['guide', guideDialog]]) {
    const dialog = $(id)
    const canvas = document.createElement('canvas')
    canvas.width = 1920
    canvas.height = 1080
    canvas.setAttribute('aria-hidden', 'true')
    dialog.prepend(canvas)
    const p = new Painter(canvas, graphics)
    p.wide = true
    result.push(windowSkin(dialog, p, sound, button => draw(p, button)))
  }
  const rate = $('rate'), options = $('cadence')
  function rateLabel() { rate.textContent = 'Frame rate · ' + rates[options.selectedIndex] }
  rate.hidden = false
  rateLabel()
  rate.onclick = () => {
    options.selectedIndex = (options.selectedIndex + 1) % rates.length
    options.onchange()
    rateLabel()
  }
  return () => result.forEach(observer => observer.disconnect())
}
