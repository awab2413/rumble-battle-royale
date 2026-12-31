const menu = document.getElementById('menuPad')
const search = document.getElementById('findToy')

// Pointer coordinates are the same at any canvas resolution, on the host,
// or over remote video. Only menu actions travel back to the host.
export function bindMenu(onPoint) {
  let moved = 0, scrolled = 0
  const at = (e, kind) => {
    const box = menu.getBoundingClientRect()
    return {
      kind, x: Math.max(0, Math.min(639, Math.floor((e.clientX - box.left) * 640 / box.width))),
      y: Math.max(0, Math.min(479, Math.floor((e.clientY - box.top) * 480 / box.height))),
    }
  }
  // On a compact phone there may be no room for a D-pad. Holding
  // an entry gives the same preview as pointing at it with a mouse.
  let finger, swallowClick = false
  const listOpen = () => !menu.hidden && menu.closest('main')?.dataset.controls === 'list'
  menu.onpointerdown = e => {
    if (!e.isPrimary) return
    swallowClick = false
    if (e.pointerType === 'mouse' || !listOpen()) return
    const start = finger = { id: e.pointerId, x: e.clientX, y: e.clientY }
    start.timer = setTimeout(() => {
      if (finger !== start || !listOpen()) return
      swallowClick = true
      onPoint(at(e, 'hover'))
    }, 370)
  }
  menu.onpointerup = menu.onpointercancel = e => {
    if (!finger || e.pointerId !== finger.id) return
    const dx = e.clientX - finger.x, dy = e.clientY - finger.y
    clearTimeout(finger.timer)
    finger = null
    if (e.type === 'pointercancel' || !listOpen()) return
    if (Math.abs(dx) > Math.max(36, 1.4 * Math.abs(dy))) {
      swallowClick = true
      onPoint({ ...at(e, 'page'), dir: -Math.sign(dx) })
    }
  }
  menu.oncontextmenu = e => { if (finger && listOpen()) e.preventDefault() }
  menu.onclick = e => {
    if (e.detail && swallowClick) { swallowClick = false; return }
    if (e.detail === 0 && e.target.tagName === 'BUTTON') {
      const box = e.target.getBoundingClientRect()
      onPoint(at({ clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }, 'tap'))
    } else onPoint(at(e, 'tap'))
  }
  menu.onpointermove = e => {
    if (finger && finger.id === e.pointerId && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) > 12) {
      clearTimeout(finger.timer)
      swallowClick = true
    }
    if (e.pointerType !== 'mouse' || performance.now() - moved < 38) return
    moved = performance.now()
    onPoint(at(e, 'hover'))
  }
  menu.onwheel = e => {
    if (!e.deltaY || e.ctrlKey) return
    e.preventDefault()
    if (performance.now() - scrolled < 230) return
    scrolled = performance.now()
    onPoint({ ...at(e, 'page'), dir: Math.sign(e.deltaY) })
  }
  search.oninput = () => onPoint({ kind: 'search', value: search.value.slice(0, 24) })
  search.onkeydown = e => {
    if (e.isComposing || !['Enter', 'Escape', 'ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    search.blur()
    if (e.key === 'Escape') {
      search.value = ''
      search.oninput()
    } else {
      // Keep confirmation and navigation behind the last search edit. The
      // battle pad travels on another connection and can arrive first.
      onPoint({ kind: 'searchKey', key: e.key })
    }
  }
  document.addEventListener('keydown', e => {
    if (search.hidden || document.activeElement === search || document.querySelector('dialog[open]')) return
    if (e.key === '/' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault()
      search.focus()
      search.select()
    }
  })
}

let lastHits = ''
export function hostButtons(view) {
  const key = view.hits.map(a => a.label + ':' + a.x + ',' + a.y).join('|')
  if (key === lastHits) return
  lastHits = key
  menu.replaceChildren(...view.hits.map(hit => {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('aria-label', hit.label)
    button.style.cssText = 'left:' + hit.x / 6.4 + '%;top:' + hit.y / 4.8 +
      '%;width:' + hit.width / 6.4 + '%;height:' + hit.height / 4.8 + '%'
    button.onfocus = () => { if (button.matches(':focus-visible')) view.action(hit, true) }
    return button
  }))
}
