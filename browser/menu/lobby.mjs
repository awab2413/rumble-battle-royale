import { ARENAS } from '../arena/index.mjs'
import { BOSSES, firstWave } from '../arena/coop.mjs'
import { allowedMove, loadoutIssue, moveIssue } from '../battle/loadout.mjs'

export const ranks = ['C', 'B', 'A', 'S'].map(rank => ARENAS.find(a => a.rank === rank))
export const COLUMNS = 5, PAGE = COLUMNS * 4, MOVE_PAGE = 8
const starterTeams = [[25, 6, 9], [133, 448, 3], [52, 445, 392], [39, 94, 395]]
const up = 2, down = 1, left = 8, right = 4, accept = 256, cancel = 512, start = 16
const random = 128, prev = 1024, next = 2048
const wrap = (n, size) => (n % size + size) % size
const advance = (items, current, dir) => items[wrap(items.indexOf(current) + dir, items.length)]
const clean = text => text.toLowerCase().normalize('NFD').replace(/\p{M}|[^\p{L}\d]/gu, '')
const pack = ({ fighter: { species, form }, first, second }) => ({ species, form, first, second })
const standard = fighter => ({ fighter, first: fighter.first, second: fighter.second })

export function computerSeats(guests, count) {
  let mask = 0
  for (let i = 3; i > 0 && count > 0; i--) {
    if (guests & (1 << i)) continue
    mask |= 1 << i
    count--
  }
  return mask
}

// Only P1 changes rules. Every seat has its own focus, search, move picker
// and editable party. No guest has to send a model, move ID or memory address.
export class Lobby {
  constructor({ collection, onStart, onInvite, sound, rng = Math.random, now = () => performance.now() }) {
    this.fighters = collection.fighters
    this.moves = new Map(collection.moves.map(m => [m.id, m]))
    this.types = ['All', ...new Set(this.fighters.flatMap(f => f.types).sort())]
    this.onStart = onStart
    this.onInvite = onInvite
    this.sound = sound || (() => {})
    this.now = now
    this.rng = rng
    this.survival = false
    this.coop = false
    this.boss = BOSSES[0]
    this.rivals = 8
    this.map = 2
    this.lives = 3
    this.cpus = 1
    this.autoCPU = true
    this.guests = 0
    this.loading = false
    this.result = null
    this.round = 0
    this.engineReady = false
    this.seats = starterTeams.map((_, i) => new PlayerMenu(this, i))
  }
  get humans() { return this.seats.filter(s => s.i === 0 || (this.guests & (1 << s.i))) }
  get cpuMask() { return this.survival ? 0 : computerSeats(this.guests, this.cpus) }
  get rank() { return ranks.find(r => r.map === this.map) }
  get mode() { return this.coop ? 'Co-op Survival' : this.survival ? 'Survival Battle' : 'Battle Royale' }
  get pending() { return this.humans.find(s => s.i && !s.ready) }
  setGuests(mask) {
    mask &= 14
    if (mask === this.guests) return
    const changed = this.guests ^ mask
    this.guests = mask
    for (const seat of this.seats) {
      if (!(changed & (1 << seat.i))) continue
      // A vacant controller can go to someone else. Only an in-progress
      // round has a committed party to reclaim on a reconnect.
      if (!this.loading) seat.resetTeam()
      seat.slot = 0
      seat.ready = false
      seat.held = 0
      seat.show('team')
    }
    if (this.autoCPU) this.cpus = mask ? 0 : 1
    this.cpus = Math.min(this.cpus, 4 - this.humans.length)
  }
  rulesChanged() {
    for (const seat of this.humans) {
      seat.ready = false
      if (seat.slot >= this.lives) {
        seat.slot = 0
        seat.show('team')
      }
      if (seat.i) seat.message('P1 changed the rules.')
    }
  }
  change(key, dir) {
    if (key === 'lives') this.lives = advance([1, 2, 3], this.lives, dir)
    if (key === 'map') this.map = advance(ranks.map(r => r.map), this.map, dir)
    if (key === 'opponents') {
      if (this.coop) this.boss = advance(BOSSES, this.boss, dir)
      else if (this.survival) this.rivals = advance([8, 12, 19], this.rivals, dir)
      else {
        this.cpus = wrap(this.cpus + dir, 5 - this.humans.length)
        this.autoCPU = false
      }
    }
    this.rulesChanged()
  }
  draw(exclude = new Set()) {
    const choices = this.fighters.filter(f => !exclude.has(f.species))
    const items = []
    while (items.length < this.lives) {
      const fighter = choices.splice(Math.floor(this.rng() * choices.length), 1)[0]
      if (!fighter) throw Error('Not enough fighters.')
      if (!items.some(t => t.fighter.species === fighter.species)) items.push(standard(fighter))
    }
    return items
  }
  start() {
    const host = this.seats[0]
    if (this.loading) return
    if (!this.engineReady) return host.message('The arena is still loading.')
    if (!(this.survival || this.cpus || this.guests)) return host.message('Invite a friend or add a CPU.')
    if (this.pending) return host.message('Waiting for P' + (this.pending.i + 1) + ' to get ready.')
    for (const seat of this.humans) if (!seat.checkTeam()) return
    const parties = [[], [], [], []]
    const used = new Set()
    for (const seat of this.humans) {
      parties[seat.i] = seat.team.slice(0, this.lives).map(pack)
      for (const t of parties[seat.i]) used.add(t.species)
    }
    const cpuMask = this.cpuMask
    parties.forEach((_, i) => {
      if (!(cpuMask & (1 << i))) return
      parties[i] = this.draw(used).map(pack)
      for (const t of parties[i]) used.add(t.species)
    })
    this.match = { parties, lives: this.lives, cpuMask, map: this.map, rivals: this.survival ? this.rivals : 0 }
    if (this.coop) Object.assign(this.match, {
      coop: true, boss: this.boss.species, rivals: firstWave(this.humans.length),
    })
    this.loading = true
    this.launchedAt = this.now()
    for (const seat of this.humans) seat.held = 0
    this.onStart(this.match)
  }
  returnToTeams(reason, finished) {
    this.loading = false
    this.result = null
    if (finished) this.round++
    for (const seat of this.humans) {
      seat.held = 0
      seat.ready = false
      seat.slot = 0
      seat.show('team', finished ? 'start' : 'toy')
      if (reason) seat.message(reason)
    }
  }
}

export class PlayerMenu {
  constructor(room, seat) {
    this.room = room
    this.i = seat
    this.resetTeam()
    this.show(seat ? 'team' : 'title')
  }
  resetTeam() {
    this.team = starterTeams[this.i].map(n => standard(this.room.fighters.find(f => f.species === n)))
    this.slot = this.held = this.index = this.type = 0
    this.ready = this.flipping = false
    this.search = ''
  }
  get toy() { return this.team[this.slot] }
  get list() { return this.screen === 'moves' ? this.choices : this.filtered }
  get pageSize() { return this.screen === 'moves' ? MOVE_PAGE : PAGE }
  get page() { return Math.floor(this.index / this.pageSize) }
  get pages() { return Math.max(1, Math.ceil(this.list.length / this.pageSize)) }
  get actions() {
    if (this.screen === 'title') return ['versus', 'coop', 'survival', 'invite']
    if (this.screen === 'rules') return ['lives', 'opponents', 'map', 'choose', 'invite', 'back']
    return ['toy', 'first', 'second', 'defaults', 'roll', 'start', ...(this.i ? [] : ['back'])]
  }
  cue(kind) { this.room.sound(this.i, kind) }
  show(screen, focus) {
    this.screen = screen
    this.opened = this.room.now()
    this.note = ''
    this.focus = focus || this.actions[0]
    this.lastFocus = this.opened
  }
  message(note) {
    this.note = note
    this.until = this.room.now() + 2300
  }
  openPicker() {
    this.ready = false
    this.search = ''
    this.type = 0
    this.show('picker', 'entry')
    this.filter()
    this.index = this.filtered.indexOf(this.toy.fighter)
  }
  openMoves(key) {
    this.ready = false
    this.moveKey = key
    this.show('moves', 'entry')
    const ids = this.toy.fighter.moves.filter(allowedMove)
    this.choices = key === 'second' ? [0, ...ids] : ids
    this.index = Math.max(0, this.choices.indexOf(this.toy[key]))
  }
  filter(value = this.search) {
    this.search = value.slice(0, 24)
    const term = clean(this.search)
    const type = this.room.types[this.type]
    this.filtered = this.room.fighters.filter(f => (!this.type || f.types.includes(type)) &&
      (!term || clean(f.name).includes(term) || String(f.species).padStart(3, '0').startsWith(term)))
    this.index = 0
  }
  setToy(fighter) {
    const other = this.team.findIndex(t => t.fighter.species === fighter.species)
    if (other !== -1 && other !== this.slot) {
      const previous = this.team[other]
      this.team[other] = this.toy
      this.team[this.slot] = previous
    }
    if (this.toy.fighter !== fighter) this.team[this.slot] = standard(fighter)
    this.show('team')
  }
  setMove(id) {
    const restricted = moveIssue(id)
    if (restricted) {
      this.message(restricted)
      this.cue('cancel')
      return
    }
    const other = this.moveKey === 'first' ? 'second' : 'first'
    const t = this.toy
    if (id === t[other]) {
      if (this.moveKey === 'second' && !t.second) {
        this.message('Already set to button 2.')
        this.cue('cancel')
        return
      }
      t[other] = t[this.moveKey]
    }
    t[this.moveKey] = id
    this.show('team', this.moveKey)
    const issue = loadoutIssue(t, this.room.moves)
    if (issue) {
      this.focus = other
      this.message(issue)
    }
  }
  checkTeam() {
    for (const [i, toy] of this.team.slice(0, this.room.lives).entries()) {
      const issue = loadoutIssue(toy, this.room.moves)
      if (!issue) continue
      this.ready = false
      this.slot = i
      this.show('team', 'first')
      this.message(issue)
      this.cue('cancel')
      return false
    }
    return true
  }
  roll() {
    const picks = this.room.draw()
    // Keep unused slots unique if the host later increases the party size.
    const used = new Set(picks.map(t => t.fighter.species))
    this.team = [...picks, ...this.team.filter(t => !used.has(t.fighter.species))].slice(0, 3)
    this.ready = false
    this.show('team', 'roll')
  }
  back() {
    if (this.screen === 'title') return
    this.cue('cancel')
    if (this.screen === 'picker' || this.screen === 'moves') {
      this.show('team', this.screen === 'moves' ? this.moveKey : 'toy')
    } else if (this.screen === 'team') {
      if (this.i) { this.ready = false; this.focus = 'toy' }
      else this.show('rules', 'choose')
    } else this.show('title', this.room.coop ? 'coop' : this.room.survival ? 'survival' : 'versus')
  }
  point(key, slot, index) {
    if (key === this.focus && (slot == null || this.slot === slot) && (index == null || this.index === index)) return
    if (slot != null) this.slot = slot
    if (index != null) this.index = index
    this.focus = key
    this.lastFocus = this.room.now()
    this.note = ''
    this.cue('cursor')
  }
  activate(key = this.focus, dir = 1) {
    if (this.room.loading) return
    if (key === 'back') return this.back()
    const r = this.room
    if (key === 'opponents' && !r.survival && r.guests === 14) return this.cue('cancel')
    this.cue('accept')
    if (key === 'invite' && !this.i) return r.onInvite()
    if (this.screen === 'title') {
      const coop = key === 'coop', survival = coop || key === 'survival'
      if (survival !== r.survival || coop !== r.coop) {
        r.survival = survival
        r.coop = coop
        r.rulesChanged()
      }
      this.show('rules')
    } else if (this.screen === 'rules') {
      if (key === 'choose') this.show('team')
      else r.change(key, dir)
    } else if (key === 'start') {
      if (!this.i) r.start()
      else this.ready = !this.ready && this.checkTeam()
    } else if (key === 'roll') this.roll()
    else if (key === 'toy') this.openPicker()
    else if (key === 'first' || key === 'second') this.openMoves(key)
    else if (key === 'defaults') {
      this.team[this.slot] = standard(this.toy.fighter)
      this.ready = false
      this.show('team', 'first')
      this.message('Default moves restored.')
    } else if (key === 'type') {
      this.type = wrap(this.type + dir, r.types.length)
      this.filter()
    } else if (key === 'entry' && this.list.length) {
      if (this.screen === 'moves') this.setMove(this.choices[this.index])
      else this.setToy(this.filtered[this.index])
    } else if (key === 'page') this.turn(dir)
  }
  turn(dir) {
    const length = this.pageSize
    const index = wrap(this.page + dir, this.pages) * length + (this.index % length)
    this.point('entry', null, Math.max(0, Math.min(index, this.list.length - 1)))
  }
  key(mask) {
    if (!mask || this.room.loading) return
    if (mask & cancel) return this.back()
    if (mask & start) {
      if (this.screen === 'team') return this.activate('start')
      if (this.screen === 'rules') return this.activate('choose')
    }
    if (mask & (accept | start)) return this.activate()
    if (this.screen === 'team' && mask & random) return this.activate('roll')
    const dx = mask & left ? -1 : mask & right ? 1 : 0
    const dy = mask & up ? -1 : mask & down ? 1 : 0
    const bump = mask & prev ? -1 : mask & next ? 1 : 0
    if (this.screen === 'picker' || this.screen === 'moves') {
      if (bump) return this.turn(bump)
      if (this.screen === 'moves' && dx) return this.turn(dx)
      if (mask & random && this.screen === 'picker') {
        this.point('entry', null, Math.floor(this.room.rng() * this.filtered.length))
        return
      }
      if (this.screen === 'picker') {
        if (this.focus === 'type') {
          if (dx) return this.activate('type', dx)
          if (dy && this.list.length) return this.point('entry', null, this.index)
        }
        if (dy < 0 && this.index % PAGE < COLUMNS) return this.point('type')
      }
      if (this.list.length && (dx || dy)) {
        const stride = this.screen === 'picker' ? COLUMNS : 1
        this.point('entry', null, wrap(this.index + (dx || dy * stride), this.list.length))
      }
      return
    }
    if (dy) return this.point(advance(this.actions, this.focus, dy))
    if (this.screen === 'rules' && dx && ['lives', 'map', 'opponents'].includes(this.focus)) {
      return this.activate(this.focus, dx)
    }
    if (this.screen === 'team' && (dx || bump)) {
      if (dx && ['roll', 'start', 'back'].includes(this.focus)) {
        return this.point(advance(this.actions.slice(4), this.focus, dx))
      }
      return this.point(this.focus, wrap(this.slot + (dx || bump), this.room.lives))
    }
  }
  pad(mask) {
    const edge = mask & ~this.held
    this.held = mask
    if (edge & 15) this.repeatAt = this.room.now() + 330
    this.key(edge)
  }
  tick(now) {
    if (!this.room.loading && (this.held & 15) && now >= this.repeatAt) {
      this.key(this.held & 15)
      this.repeatAt = now + 105
    }
    if (this.until < now) this.note = ''
  }
}
