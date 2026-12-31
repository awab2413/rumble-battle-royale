import { balancedStats, POWER } from '../bootstrap/roster.mjs'
import { idlePortrait, portrait } from '../catalog/portraits.mjs'
import { COLUMNS } from './lobby.mjs'
import { Painter, gold } from './paint.mjs'

const space = [0, 320, 214, 103]
const framePeriod = 1000 / 20
const rowName = ['First', 'Second', 'Third']
const terrain = { 2: 'Water', 8: 'Sand', 6: 'Lava', 4: 'Sky' }
const select = { font: 'title', align: 'left' }
const end = { align: 'right' }
const center = { font: 'title' }
const left = { align: 'left' }
const yellow = { color: gold }
const clamp = x => Math.max(0, Math.min(1, x))
// Stay on the same WebRTC video track when a phone rotates. Only the
// layout changes. The wire protocol always uses 640 × 480 hit coordinates.
const tallX = 640 / 416, tallY = 480 / 696

// Some moves have an empty entry in the game's English message table.
// Use their attack pattern to give the player a positioning tip.
export function moveNotes(move) {
  if (!move) return ['Remove the second move.']
  let text = move.description
  if (!text) {
    if (!move.power) text = 'This move does no damage.'
    else switch (move.rangeType) {
      case 2: text = 'Aim straight ahead at the foe.'; break
      case 3: text = 'It hits foes all around you.'; break
      case 4: text = 'Aim at the spot where the foe will be.'; break
      case 7: text = 'The attack follows the foe.'; break
      case 8: text = 'You dash toward the foe.'; break
      case 9: text = 'You move and strike the foe.'; break
      case 5: case 6: case 10: case 11: case 12: case 15:
        text = 'You can hit the foe from a distance.'; break
      default: text = 'Get close to the foe before attacking.'
    }
  }
  const lines = []
  for (const word of text.split(' ')) {
    if (!lines.length || lines.at(-1).length + word.length >= 25) lines.push(word)
    else lines[lines.length - 1] += ' ' + word
  }
  return lines
}

// Layout and input share one table of logical hit areas. Remote players
// only control their own seat. x and y are always game-space coordinates.
export class MenuView {
  constructor(target, player, graphics, models) {
    this.target = target
    this.p = new Painter(target, graphics)
    this.seat = player
    this.room = player.room
    this.models = models
    this.hits = []
    this.preview = document.createElement('canvas')
    // Rasterize the original mesh at its display size. Guests have a
    // smaller video surface and don't need a full-resolution host preview.
    this.preview.width = this.preview.height = target.height >= 1080 ? 256 : 144
    this.spin = this.preview.getContext('2d')
    this.focused = -1
    this.portrait = false
  }
  get tall() { return this.portrait && !this.room.loading }
  hit(key, label, x, y, width, height, options = {}) {
    if (this.tall) {
      x *= tallX
      y *= tallY
      width *= tallX
      height *= tallY
    }
    this.hits.push({ key, label, x, y, width, height, ...options })
  }
  match(x, y) {
    return this.hits.find(a => x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height)
  }
  action(hit, hover) {
    if (!hit || this.room.loading) return
    const { key, slot, index, dir } = hit
    if (!hover || !['page', 'back'].includes(key)) this.seat.point(key, slot, index)
    if (!hover) this.seat.activate(key, dir)
  }
  event({ kind, x, y, dir, value, key }) {
    if (this.room.loading) return
    const s = this.seat
    if (kind === 'search') {
      if (s.screen === 'picker' && typeof value === 'string') {
        s.filter(value)
        s.focus = 'entry'
      }
    } else if (kind === 'searchKey') {
      if (s.screen !== 'picker') return
      if (key === 'Enter') s.key(256)
      else if (key === 'ArrowUp') s.key(2)
      else if (key === 'ArrowDown') s.key(1)
    } else if (kind === 'page') {
      if (s.screen === 'picker' || s.screen === 'moves') s.turn(dir)
    } else this.action(this.match(x, y), kind === 'hover')
  }
  button(key, label, x, y, w = 190, h = 36, dim = false) {
    this.p.button(label, x, y, w, h, key === this.seat.focus, dim)
    this.hit(key, label, x - w / 2, y - h / 2, w, h)
  }
  back(x, y, size) {
    this.p.back(x, y, this.seat.focus === 'back', size)
    this.hit('back', 'Back', x - size * .8, y - size / 2, size * 1.6, size)
  }
  // Sample the native idle clip. The team faces the player. Leave a toy
  // highlighted in the collection to see it turn all the way around.
  turn(fighter, x, y, size, room = 1) {
    const model = this.models?.[fighter.icon]
    if (!model) return this.p.toy(fighter, x, y, size)
    const orbit = this.seat.screen === 'picker'
    if (this.focused !== fighter.icon || this.orbit !== orbit) {
      this.focused = fighter.icon
      this.orbit = orbit
      this.turnAt = this.now
      this.frame = -1
    }
    const frame = Math.floor((this.now - this.turnAt) / framePeriod)
    if (frame !== this.frame) {
      const n = this.preview.width
      const image = orbit ?
        portrait(model, n, model.camera.angle + Math.max(0, frame - 22) * 2.7, frame * framePeriod) :
        idlePortrait(model, n, this.now)
      this.span = image.span
      this.spin.putImageData(new ImageData(image.pixels, n, n), 0, 0)
      this.frame = frame
    }
    this.p.toy(fighter, x, y, size, this.preview, 0, this.span, room)
  }
  reserve(fighter, x, y, size, room) {
    const clip = this.p.g.reserves.get(fighter.icon)
    if (!clip) return this.p.toy(fighter, x, y, size)
    const row = Math.floor((this.now % clip.duration) * clip.count / clip.duration)
    this.p.toy(fighter, x, y, size, clip.sheet, row, clip.span, room)
  }
  title() {
    const { p, seat: s, room: r } = this
    p.logo(320, 119 + Math.sin(this.now / 850) * 1.5, 232, 189)
    this.button('versus', 'Battle Royale', 320, 246)
    this.button('coop', 'Co-op Survival', 320, 286)
    this.button('survival', 'Survival Battle', 320, 326)
    this.button('invite', r.guests ? 'Invite Friends  (' + r.humans.length + '/4)' : 'Invite Friends', 320, 366)
    const hint = {
      versus: 'Face off with friends or CPU opponents.',
      coop: 'Team up through three waves and a boss battle!',
      survival: 'Fight up to 19 CPU rivals in one big battle!',
      invite: 'Invite up to three friends to play online.',
    }[s.focus]
    p.text(hint, 320, 416, 19, { font: 'copy', max: 480 })
    if (r.guests) this.seats(320, 451)
  }
  seats(x, y) {
    const { p, room: r } = this
    let leftX = x - 32 * (r.humans.length - 1)
    for (const s of r.humans) {
      p.seat(s.i, leftX - 18, y, 23)
      p.text(s.i ? s.ready ? 'Ready' : 'Picking' : 'Host', leftX + 12, y, 14,
        { max: 39, color: s.ready ? gold : '#fff' })
      leftX += 64
    }
  }
  rules() {
    const { p, seat: s, room: r } = this
    p.panel(r.mode, 24, 592)
    const settings = [
      ['lives', 'Team Size', r.lives + ' Pokémon'],
      r.coop ? ['opponents', 'Boss', r.boss.name] :
      ['opponents', r.survival ? 'CPU Rivals' : 'CPU Players', r.survival ? String(r.rivals) : r.cpus ? String(r.cpus) : 'None'],
      ['map', 'Arena', r.rank.name],
    ]
    p.frame('title', 84, 100, 278, 159)
    p.frame('title', 371, 100, 185, 159)
    p.rect(376, 105, 175, 149, '#000')
    p.tile('stage_' + r.map, 377, 106, 173, 87)
    p.heading(terrain[r.map] + ' Arena', 464, 214, 23, 160)
    for (const [i, map] of [2, 8, 6, 4].entries()) {
      p.rect(434 + i * 16, 237, 12, 5, r.map === map ? gold : '#53606a')
    }
    this.hit('map', 'Next arena', 371, 100, 185, 159, { dir: 1 })
    settings.forEach(([key, text, value], i) => {
      const y = 132 + i * 47
      const active = key === s.focus
      const fixed = key === 'opponents' && !r.survival && r.guests === 14
      if (active) p.selected(90, y - 20, 265, 40)
      p.text(text, 102, y, 22, { ...select, max: 106 })
      p.text(value, 282, y, 22, { ...center, max: 80, color: active ? gold : '#fff' })
      if (!fixed) {
        p.arrow(225, y, true, 19, active)
        p.arrow(339, y, false, 19, active)
        this.hit(key, 'Decrease ' + text, 209, y - 21, 31, 42, { dir: -1 })
        this.hit(key, 'Increase ' + text, 240, y - 21, 115, 42, { dir: 1 })
        this.hit(key, text, 90, y - 21, 119, 42)
      }
    })
    const hint = r.coop ? (s.focus === 'map' && [4, 6].includes(r.map) ?
      'Watch out! The boss has help in this arena.' : 'Beat three waves, then face ' + r.boss.name + ' together!') :
      s.focus === 'opponents' ? (r.survival ? 'Defeat all the other Pokémon to win!' :
      'Up to four players can battle at once.') : s.focus === 'map' ?
      (r.survival ? 'Higher ranks have tougher CPU rivals.' : 'Choose the arena where you want to battle.') :
      r.lives === 1 ? 'One Pokémon. One life.' : 'One life per Pokémon. Pick in battle order.'
    p.text(hint, 320, 280, 17, { font: 'copy' })
    this.button('choose', 'Choose Pokémon', 320, 317, 208, 36)
    this.button('invite', 'Invite Friends', 320, 359, 190, 34)
    this.back(121, 390, 38)
    if (r.guests) this.seats(320, 393)
  }
  bar(title, sub) {
    const { seat: s, room: r, p } = this
    p.frame('title', 18, 11, this.tall ? 382 : 604, 49)
    p.tile('frame_title_bk_' + (s.i + 1) + 'p', 26, 19, this.tall ? 139 : 184, 33)
    p.seat(s.i, 44, 35, 30)
    p.text(title, 65, 35, 23, { ...select, max: this.tall ? 98 : 135 })
    if (this.tall) return p.text(sub, 178, 35, 17, { ...left, max: 208 })
    p.text(sub, 222, 35, 17, { ...left, max: Math.min(235, 380 - r.humans.length * 64) })
    if (r.humans.length === 1) p.text(r.rank.name, 595, 35, 20, { ...end, font: 'title' })
    else this.seats(610 - r.humans.length * 32, 35)
  }
  spec(toy, x, y, slot) {
    const { p, room: r, seat: s } = this
    const { fighter: f } = toy
    const edit = slot !== undefined
    const focused = slot === s.slot
    const { hp } = balancedStats(f.attack, f.defense, f.vitality, f.speed)
    p.tile('frame_piispec', x - 83, y, 166, 187)
    p.text(f.name.toUpperCase(), x - 72, y + 18, 22, { ...left, max: 128 })
    p.text('Power', x - 72, y + 39, 18, left)
    p.text(POWER, x + 72, y + 39, 22, { ...yellow, ...end, aspect: .82 })
    f.types.forEach((t, i) => p.type(t, x - 72 + 74 * i, y + 57, 70, 16))
    p.text('HP', x - 72, y + 76, 17, left)
    p.text(hp + ' / ' + hp, x + 72, y + 76, 18, { ...yellow, ...end })
    p.tile('gauge_green', x - 72, y + 86, 144, 4)
    for (const [n, key] of ['first', 'second'].entries()) {
      const m = r.moves.get(toy[key])
      const top = y + 94 + n * 42
      const over = edit && focused && s.focus === key
      if (over) p.selected(x - 74, top, 148, 41)
      p.tile('btn_wiiremote_' + (2 - n), x - 70, top + 3, 16, 16)
      p.text(m?.name || '-----', x - 51, top + 11, 18, { ...left, max: 118 })
      if (m) {
        p.type(m.type, x - 70, top + 30, 65, 15)
        p.stars(m.stars, x + 4, top + 30, 12, f.types.includes(m.type))
      }
      if (edit) {
        this.hit(key, 'Change ' + f.name + ' move ' + (2 - n), x - 74, top, 148, 42, { slot })
        if (over) p.arrow(x - 84, top + 19, false, 15, true)
      }
    }
  }
  tallTeam() {
    const { room: r, seat: s, p } = this
    const pitch = r.lives === 3 ? 189 : 219
    if (r.lives === 1) {
      this.turn(s.toy.fighter, 208, 163, 186, 1.65)
      p.button('Change Pokémon', 208, 279, 205, 38, s.focus === 'toy')
      this.hit('toy', 'Change Pokémon 1', 94, 68, 228, 235, { slot: 0 })
      this.spec(s.toy, 208, 318, 0)
      p.button('Default Moves', 208, 538, 162, 34, s.focus === 'defaults')
      this.hit('defaults', 'Restore moves 1', 118, 515, 180, 48, { slot: 0 })
    } else for (let slot = 0; slot < r.lives; slot++) {
      const y = 255 + (slot - (r.lives - 1) / 2) * pitch
      const t = s.team[slot], active = slot === s.slot
      if (active) this.turn(t.fighter, 110, y + 51, 106, 1.27)
      else this.reserve(t.fighter, 110, y + 53, 98, 1.27)
      p.text(slot + 1, 39, y + 25, 19, yellow)
      p.button('Change Pokémon', 110, y + 121, 164, 32, active && s.focus === 'toy')
      this.hit('toy', 'Change Pokémon ' + (slot + 1), 16, y, 190, 140, { slot })
      this.spec(t, 313, y, slot)
      p.button('Default Moves', 110, y + 162, 152, 30, active && s.focus === 'defaults')
      this.hit('defaults', 'Restore moves ' + (slot + 1), 24, y + 141, 174, 44, { slot })
    }
    if (r.lives < 3) p.text('Tap a Pokémon or a move to change it.', 208, 593, 17, { font: 'copy' })
    this.seats(208, 647)
    this.button('roll', 'Random Team', 108, 677, 169, 32)
    this.button('start', s.ready ? 'Not Ready' : 'Ready!', 305, 677, 175, 32)
  }
  team() {
    const { room: r, seat: s, p } = this
    const mode = r.coop ? 'Co-op  ' + r.boss.name : r.humans.length > 3 && r.survival ? 'Survival' : r.mode
    this.bar('My Team', mode + '   ' + r.lives + (r.lives === 1 ? ' Life' : ' Lives'))
    if (this.tall) return this.tallTeam()
    for (let slot = 0; slot < r.lives; slot++) {
      const x = space[r.lives] + slot * (r.lives === 2 ? 212 : 217)
      const t = s.team[slot], active = s.slot === slot
      const over = active && s.focus === 'toy'
      if (active) this.turn(t.fighter, x, 112, 98, 1.65)
      else this.reserve(t.fighter, x, 112, 90, 1.65)
      p.button('Change Pokémon', x, 171, 153, 27, over)
      this.hit('toy', 'Change Pokémon ' + (slot + 1), x - 84, 62, 168, 124, { slot })
      this.spec(t, x, 190, slot)
      p.button('Default Moves', x, 393, 128, 24, active && s.focus === 'defaults')
      this.hit('defaults', 'Restore moves ' + (slot + 1), x - 69, 379, 138, 29, { slot })
    }
    if (!s.i) this.back(54, 439, 37)
    this.button('roll', 'Random Team', 184, 439, 155, 32)
    const caption = s.i ? s.ready ? 'Not Ready' : 'Ready!' : r.pending ?
      'Waiting for P' + (r.pending.i + 1) : !r.engineReady ? 'Loading...' : r.round ? 'Battle Again!' : 'Start Battle!'
    this.button('start', caption, 461, 439, 201, 36, !s.i && !!(r.pending || !r.engineReady))
    if (s.ready) p.text('Ready!', 305, 438, 17, { ...yellow, font: 'title' })
    if (s.focus === 'first' || s.focus === 'second') {
      p.text('Pick a move to change it.', 320, 468, 15, { font: 'copy' })
    } else if (r.lives > 1) {
      p.text(s.focus === 'start' ? 'Your Pokémon enter from left to right.' :
        'Choose a Pokémon or a move to change it.', 320, 468, 15, { font: 'copy' })
    } else p.text('Choose your Pokémon and up to two moves.', 320, 468, 15, { font: 'copy' })
  }
  pageArrows() {
    const { seat: s, p } = this
    const y = 443
    const label = (s.page + 1) + ' / ' + s.pages
    p.text(label, 216, y, 17, { ...center, color: '#000' })
    if (s.pages <= 1) return
    for (const dir of [-1, 1]) {
      const x = 216 + 91 * dir
      p.arrow(x, y, dir === -1, 15, 'dark')
      this.hit('page', dir === -1 ? 'Previous page' : 'Next page', x - 43, y - 16, 86, 39, { dir })
    }
  }
  pageHint(text) {
    const touchTip = this.tall && (this.now - this.seat.opened) % 7500 < 3500
    this.p.text(touchTip ? 'Hold to preview. Swipe to turn the page.' : text, 213, 466, 15, { font: 'copy' })
  }
  picker() {
    const { room: r, seat: s, p } = this
    this.bar('Pokémon', r.lives === 1 ? 'Choose a Pokémon.' : rowName[s.slot] + ' Pokémon')
    p.frame('list', 16, 110, 388, 342)
    const type = r.types[s.type]
    p.frame('title', 16, 64, 222, 42)
    p.text(s.search || 'Search by name or No.', 30, 85, 17,
      { ...left, color: s.search ? '#fff' : '#ccc', max: 182 })
    p.button(type === 'All' ? 'All Types' : type, 322, 85, 151, 33, s.focus === 'type')
    for (const dir of [-1, 1]) {
      const x = 322 + dir * 61
      p.arrow(x, 85, dir < 0, 19, 'dark')
      this.hit('type', dir < 0 ? 'Previous type' : 'Next type', 242 + (dir > 0 ? 37 : 0), 64,
        dir > 0 ? 124 : 37, 41, { dir })
    }
    const start = s.page * s.pageSize
    const selected = s.filtered[s.index]
    if (!selected) p.text('No Pokémon found.', 210, 262, 22, center)
    for (let n = 0; n < s.pageSize; n++) {
      const f = s.filtered[start + n]
      if (!f) break
      const x = 25 + (n % COLUMNS) * 74, y = 121 + Math.floor(n / COLUMNS) * 75
      if (selected === f) p.selected(x, y, 74, 74)
      const slot = s.team.slice(0, r.lives).findIndex(t => t.fighter.species === f.species)
      if (slot >= 0) p.text(slot + 1, x + 7, y + 10, 15, yellow)
      p.toy(f, x + 37, y + 29, 55)
      p.text(f.name, x + 37, y + 64, 14, { max: 69 })
      this.hit('entry', f.name, x, y, 74, 75, { index: start + n })
    }
    this.pageArrows()
    if (selected) {
      const inTeam = s.team.find(t => t.fighter === selected)
      const x = this.tall ? 111 : 521
      p.text('No. ' + String(selected.species).padStart(3, '0'), x, this.tall ? 502 : 79, 16, { font: 'copy' })
      this.turn(selected, x, this.tall ? 569 : 143, 111)
      this.spec(inTeam || { ...selected, fighter: selected }, this.tall ? 311 : 521, this.tall ? 492 : 203)
    }
    if (this.tall) this.back(111, 654, 45)
    else this.back(519, 424, 39)
    this.pageHint(r.lives > 1 ? 'Pick a teammate again to swap places.' : 'Choose the Pokémon you want to use.')
  }
  moves() {
    const { p, room: r, seat: s } = this
    const f = s.toy.fighter
    this.bar('Moves', f.name + '     Button ' + (s.moveKey === 'first' ? '2' : '1'))
    p.frame('list', 16, 72, 388, 380)
    for (let n = 0; n < s.pageSize; n++) {
      const index = s.page * s.pageSize + n
      const id = s.choices[index]
      if (id == null) break
      const move = r.moves.get(id), y = 102 + n * 43
      if (index === s.index) p.selected(24, y - 20, 372, 40)
      if (id && (s.toy.first === id || s.toy.second === id)) {
        p.tile('btn_wiiremote_' + (s.toy.first === id ? 2 : 1), 29, y - 9, 18, 18)
      }
      p.text(move?.name || 'No move', 53, y, 20, { ...left, max: 165 })
      if (move) {
        p.type(move.type, 233, y, 71, 18)
        p.stars(move.stars, 314, y, 15, f.types.includes(move.type))
      }
      this.hit('entry', move?.name || 'No move', 23, y - 21, 374, 42, { index })
    }
    this.pageArrows()
    const m = r.moves.get(s.choices[s.index])
    this.turn(f, this.tall ? 98 : 515, this.tall ? 553 : 140, 126, this.tall ? 1.4 : 1.62)
    p.c.save()
    if (this.tall) p.c.translate(-218, 282)
    p.frame('title', 418, 216, 205, 169)
    p.text(m?.name || 'No move', 520, 239, 22, { ...center, max: 178 })
    if (m) {
      p.type(m.type, 437, 267, 73, 18)
      p.stars(m.stars, 519, 267, 16, f.types.includes(m.type))
    }
    const lines = moveNotes(m)
    lines.forEach((line, i) => p.text(line, 520, 318 + (i - (lines.length - 1) / 2) * 17,
      16, { font: 'copy', max: 180 }))
    if (m) {
      const speed = m.cycleFrames <= 35 ? 'Fast' : m.cycleFrames <= 70 ? 'Normal' : 'Slow'
      p.rect(424, 354, 193, 24, '#000a')
      p.text('Power', 430, 366, 15, left)
      p.text(m.power || '---', 507, 366, 16, { ...end, ...yellow })
      p.text('Speed', 522, 366, 15, left)
      p.text(speed, 612, 366, 16, { ...end, ...yellow, max: 44 })
    }
    p.c.restore()
    if (this.tall) this.back(98, 649, 45)
    else this.back(520, 423, 39)
    this.pageHint('Gold stars mark same-type moves.')
  }
  loading() {
    const { p, room: r, seat: s } = this
    const elapsed = Math.max(0, this.now - r.launchedAt)
    p.panel(r.mode, 24, 592)
    const arena = r.match.map
    p.frame('title', 75, 130, 185, 184)
    p.rect(80, 135, 175, 174, '#010407')
    p.tile('stage_' + arena, 81, 136, 173, 87)
    p.heading(terrain[arena] + ' Arena', 168, 245, 22, 160)
    p.text(r.rank.name, 168, 270, 18, { ...yellow, font: 'title' })
    const rivals = r.match.rivals
    const lives = r.match.lives
    p.text(r.coop ? 'Boss   ' + r.boss.name : rivals ? rivals + ' CPU Rivals' : lives + (lives === 1 ? ' Life' : ' Lives'),
      168, 294, 16, { font: 'copy', max: 161 })
    const active = r.match.parties.map((party, i) => ({ party, i })).filter(a => a.party.length)
    active.forEach(({ party, i }, n) => {
      const y = 222 - (active.length - 1) * 31 + n * 62
      // The players in the same room are looking at different controllers.
      // Let each one pick out their own lead before the arena opens.
      p.tile('frame_title_bk_' + (i + 1) + 'p', 271, y - 24, 270, 48)
      p.seat(i, 293, y, 34)
      if (r.match.cpuMask & (1 << i)) p.text('CPU', 330, y, 16, yellow)
      else if (i === s.i) p.text('You', 330, y, 17, yellow)
      party.forEach(({ species, form }, j) => {
        const f = r.fighters.find(f => f.species === species && f.form === form)
        const x = 444 - (party.length - 1) * 32 + j * 64
        if (i === s.i && !j) this.turn(f, x, y - 1, 61)
        else p.toy(f, x, y, 55)
      })
    })
    p.text('Get ready' + '.'.repeat(1 + Math.floor(elapsed / 350) % 3), 320, 370, 25, center)
    const tips = r.coop ? [
      "Fight together! Your moves won't hurt your friends.",
      'Beat each wave before time runs out!',
      'Save some strength for ' + r.boss.name + '!',
    ] : [
      'Use Protect just before a hit. Gold means counter!',
      'Let go of Sprint before the gauge runs out.',
      rivals ? 'Beat the other players and all the CPU rivals!' :
        lives > 1 ? 'Each Pokémon takes a turn in the order you chose.' : 'One Pokémon. Make it count!',
    ]
    p.text(tips[Math.floor(elapsed / 4000) % tips.length], 320, 398, 16, { font: 'copy', max: 405 })
  }
  results() {
    const { p, room: r, seat: s } = this
    const { players, result, frame } = r.result
    const { winner, timed, rivals } = result
    const teams = r.match.parties.map((party, i) => ({ i, toys: party.map(({ species, form }) =>
      r.fighters.find(f => f.species === species && f.form === form)) })).filter(a => a.toys.length)
    const winning = teams.find(t => t.i + 1 === winner)
    // The upper left of this window already contains the Wii script's
    // P1 WON / KO message. Keep the dialog, down arrow and stage intact.
    p.c.drawImage(frame, 0, 0, 640, 480)
    if (r.match.coop) {
      const boss = r.fighters.find(f => f.species === r.match.boss && !f.form)
      const msg = result.cleared ? r.boss.name + ' beaten!' :
        result.wave === 4 ? 'Boss Battle' : 'Wave ' + result.wave + ' of 3'
      if (boss) this.turn(boss, 422, 146, 126)
      p.text(msg, 145, 134, 27, { ...select, ...yellow, max: 195 })
      p.text(result.defeated + ' / ' + result.total + ' defeated', 145, 174, 21, left)
    } else if (winning) {
      const player = players[winning.i]
      // Recoil can take out both active toys while the winning side still
      // has a reserve. Show the first surviving toy, in party order.
      const toy = winning.toys[winning.toys.length - player.left] ?? winning.toys.at(-1)
      this.turn(toy, 418, 143, 137)
      p.text((player.cpu ? 'CPU   ' : '') + toy.name, 145, 129, 28, { ...select, ...yellow, max: 193 })
      p.text(player.left + (player.left === 1 ? ' life left' : ' lives left'), 145, 163, 21, select)
      if (player.alive) p.text('HP   ' + player.hp + ' / ' + player.maxHp, 145, 190, 20, left)
      else if (player.left) p.text('In reserve', 145, 190, 20, select)
    } else {
      const msg = rivals ? 'The CPU rivals held on!' : "It's a draw!"
      p.text(msg, 145, 136, 26, { ...select, ...yellow, max: 327 })
      if (r.match.rivals) p.text((r.match.rivals - rivals) + ' / ' + r.match.rivals + ' rivals defeated', 145, 174, 20, left)
    }
    if (timed) p.text("Time's up!", 480, 74, 18, { ...end, ...yellow })
    teams.forEach(({ i, toys }, n) => {
      const x = 320 + (n - (teams.length - 1) / 2) * 153, player = players[i]
      p.frame('title', x - 74, 264, 148, 111)
      p.rect(x - 69, 269, 138, 101, '#010409ee')
      p.tile('frame_title_bk_' + (i + 1) + 'p', x - 69, 269, 138, 30)
      p.seat(i, x - 51, 284, 27)
      const remaining = player.left + (player.left === 1 ? ' life' : ' lives')
      p.text(winner === i + 1 ? 'Winner!' : player.left ? remaining : 'Out', x + 6, 284, 20,
        { ...center, max: 66, color: winner === i + 1 ? gold : '#fff' })
      if (player.cpu) p.text('CPU', x + 65, 284, 12, end)
      toys.forEach((toy, j) => {
        const cx = x + 44 * (j - (toys.length - 1) / 2)
        const alive = j >= toys.length - player.left
        p.c.save()
        p.c.globalAlpha = alive ? 1 : .42
        p.toy(toy, cx, 329, toys.length > 1 ? 47 : 52)
        p.c.restore()
        if (alive) {
          const current = player.alive && j === toys.length - player.left
          const fraction = current && player.maxHp ? clamp(player.hp / player.maxHp) : 1
          p.tile('gauge_red', cx - 15, 357, 30, 4)
          if (fraction) p.tile('gauge_green', cx - 15, 357, Math.max(1, 30 * fraction), 4)
        } else p.text('KO', cx, 356, 13, { color: '#ff9389' })
      })
    })
    if (s.i) p.text('Waiting for P1...', 320, 423, 22, center)
    else {
      p.button('Next Round', 320, 423, 175, 37, true)
      this.hit('continue', 'Next round', 226, 401, 188, 44)
    }
  }
  draw(now = performance.now()) {
    this.now = now
    const { p, seat: s } = this
    p.wide = !this.tall
    s.tick(now)
    this.hits.length = 0
    p.background()
    if (this.room.result) this.results()
    else if (this.room.loading) this.loading()
    else {
      p.c.save()
      if (this.tall) p.c.scale(tallX, tallY)
      const progress = clamp((now - s.opened) / 155)
      // Rumble's title/option panes open horizontally.
      if (progress < 1 && s.screen !== 'title') {
        const centerX = this.tall ? 208 : 320
        p.c.translate(centerX, 0)
        p.c.scale(1 - (1 - progress) ** 3, 1)
        p.c.translate(-centerX, 0)
      }
      this[s.screen]()
      p.c.restore()
    }
    if (s.note && !this.room.loading) {
      p.c.save()
      if (this.tall) {
        p.c.translate(320, 230)
        p.c.scale(tallX * .89, tallY * .89)
        p.c.translate(-320, -223)
      }
      p.frame('win', 110, 173, 420, 99)
      p.text(s.note, 320, 223, 23, { font: 'title', max: 374 })
      p.c.restore()
    }
  }
}
