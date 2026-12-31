// Browser worker port of accelerator/rules.h. Call restore on the native
// multiplayer selector, then step once before each frame of simulation.
import { Memory } from './memory.mjs'
import { Selector } from './selector.mjs'
import { Abilities, PROTECT, SPRINT } from './abilities.mjs'
import { guardMeter } from './protect.mjs'
import { Party } from './party.mjs'
import { Bots } from './bots.mjs'
import { confirmTeams } from './teams.mjs'
import { CoopClock } from '../arena/coop.mjs'
import { ArenaClock, readRivals, RECOIL_FRAMES, setLastReserveGate } from '../arena/index.mjs'

export { inspectSelector } from './selector.mjs'
export const Phase = Object.freeze({ Setup: 0, Select: 1, Entry: 3, Ring: 4 })
const { Setup, Select, Entry, Ring } = Phase
const START = 16, RANDOM = 128, ACCEPT = 256, CANCEL = 512

function seats(make) { return Array.from({ length: 4 }, (_, i) => make(i)) }
function slot() {
  return { pending: 0, wait: 0, advance: 0, skips: 0, rolling: 0, aimed: 0, joined: false, closing: 0 }
}
function popcount(n) {
  let count = 0
  while (n) { n &= n - 1; count++ }
  return count
}

export class Battle {
  constructor({ mem1, mem2, names = [], moves = [], scripts = {}, random = Math.random, teamMode = false }) {
    this.mem = new Memory({ mem1, mem2 })
    this.teamMode = teamMode
    this.names = names
    this.moves = moves
    this.scripts = scripts
    this.random = random
    this.lives = 1
    this.cpus = this.guests = this.mask = this.joined = this.roundIndex = 0
    this.phase = Setup
  }

  cpuLimit() { return 3 - popcount(this.guests) }
  computer(i) { return !!(this.mask & (1 << i)) }
  label(i) { return (this.computer(i) ? 'CPU ' : 'P') + (i + 1) }

  setGuests(mask) {
    const lost = this.guests & ~mask & ~this.mask
    this.guests = mask & 14
    if (this.phase === Setup) this.cpus = Math.min(this.cpus, this.cpuLimit())
    if (this.phase === Select || this.phase === Entry) {
      this.departed |= lost
      this.rejoin &= this.guests
    }
  }

  shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1))
      const toy = list[i]
      list[i] = list[j]
      list[j] = toy
    }
    return list
  }

  restore({ rematch = false, scripts = this.scripts } = {}) {
    this.scripts = scripts
    this.draft = this.recover = this.clock = null
    this.rejoin = rematch ? this.joined & this.guests : 0
    this.roundIndex = rematch ? this.roundIndex + 1 : 0
    this.mask = rematch ? this.mask : 0
    this.cpus = Math.min(this.cpus, this.cpuLimit())
    this.joined = this.focus = this.frameNo = this.departed = this.alertTicks = 0
    this.firstReady = 0
    this.accepted = false
    this.alert = ''
    this.started = false
    this.result = null
    this.resultFrames = this.acceptFrames = 0
    this.phase = rematch ? Select : Setup
    this.delay = rematch ? 10 : 0
    this.slots = seats(slot)
    this.picks = seats(() => [])
    this.swapping = [0, 0, 0, 0]
    this.wasBench = [0, 0, 0, 0]
    this.last = [0, 0, 0, 0]
    this.pressed = [0, 0, 0, 0]
    this.repeat = [0, 0, 0, 0]
    this.input = [0, 0, 0, 0]
    this.roster = this.shuffle(this.mem.roster())
    this.party = new Party(this.mem, scripts)
    this.abilities = new Abilities(this.mem, scripts, this.teamMode)
    this.selector = new Selector(this.mem, this.roster.length)
    this.bots = new Bots(this.mem, this.mask)
    return this.bindings()
  }

  bindings() {
    return {
      installed: this.selector.installed, abilities: !!this.abilities.code,
      gates: this.party.gates.length, roster: this.roster.length
    }
  }

  warn(message) {
    this.alert = message
    this.alertTicks = 130
    return false
  }

  returning() {
    return this.phase === Ring && this.started && this.mem.mapID() === 1
  }

  configure(row, dir) {
    if (this.phase !== Setup || (row !== 0 && row !== 1)) return
    this.focus = row
    const choices = this.cpuLimit() + 1
    if (row === 0) this.lives = 1 + (this.lives - 1 + Math.sign(dir) + 3) % 3
    else this.cpus = (this.cpus + Math.sign(dir) + choices) % choices
  }

  choose() {
    if (this.phase !== Setup) return false
    if (((this.lives > 1 || this.cpus) && (!this.selector.installed || this.roster.length < 12)) ||
        (this.lives > 1 && this.party.gates.length !== 4)) {
      return this.warn('Party data unavailable')
    }
    this.mask = 0
    let todo = this.cpus
    for (let i = 3; i > 0 && todo; i--) {
      if (this.guests & (1 << i)) continue
      this.mask |= 1 << i
      todo--
    }
    this.bots = new Bots(this.mem, this.mask)
    this.phase = Select
    this.frameNo = this.alertTicks = 0
    this.delay = 10
    return true
  }

  busy(toy) {
    for (let i = 0; i < 4; i++) {
      if (this.picks[i].includes(toy) || this.slots[i].pending === toy || this.mem.lock(i) === toy) return true
    }
    return false
  }

  drawCpu(reserve) {
    let fallback = 0
    for (const toy of this.roster) {
      if (this.busy(toy)) continue
      if (!reserve) return toy
      const dex = this.mem.species(toy)
      if (!this.picks.some(party => party.some(t => this.mem.species(t) === dex))) return toy
      if (!fallback) fallback = toy
    }
    return fallback
  }

  fillComputers() {
    for (let i = 1; i < 4; i++) {
      if (!this.computer(i)) continue
      while (this.picks[i].length < this.lives) {
        const toy = this.drawCpu(true)
        if (!toy) return false
        this.picks[i].push(toy)
      }
    }
    return true
  }

  pop(i) {
    this.picks[i].pop()
    this.slots[i].advance = this.alertTicks = 0
  }

  clearSeat(i) {
    this.picks[i].length = 0
    this.slots[i] = slot()
    this.selector.setLead(i)
  }

  dealParty(i) {
    const available = this.roster.filter(toy => !this.busy(toy))
    if (available.length < this.lives) return false
    const party = this.picks[i]
    for (const toy of this.shuffle(available)) {
      const dex = this.mem.species(toy)
      if (!party.some(t => this.mem.species(t) === dex)) party.push(toy)
      if (party.length === this.lives) return true
    }
    return false
  }

  rollParty(i) {
    const s = this.slots[i]
    const held = this.mem.lock(i)
    if (s.aimed && held && held === this.picks[i][0]) {
      s.rolling = s.aimed = this.alertTicks = 0
      return 0
    }
    const elapsed = 180 - s.rolling
    if (!--s.rolling) {
      if (!held) {
        this.picks[i].length = 0
        this.selector.setLead(i)
      }
      s.aimed = 0
      this.warn(this.label(i) + '  •  Press R to try again')
      return 0
    }
    // Join an empty seat or cancel a ready lineup before making a new draw.
    const enabled = this.mem.enabled(i)
    if (!enabled || held) return elapsed % 30 < 4 ? (enabled ? CANCEL : ACCEPT) : 0
    s.joined = true
    if (!s.aimed) {
      if (elapsed < 5 || !this.selector.highlighted(i)) return 0
      this.picks[i].length = 0
      s.pending = s.advance = this.alertTicks = 0
      this.selector.setLead(i)
      if (!this.dealParty(i)) {
        this.picks[i].length = s.rolling = 0
        this.warn('Not enough available Pokémon')
        return 0
      }
      s.aimed = 1
    }
    // Retry a missed D-pad pulse with the original reserved lead.
    const frame = (s.aimed++ - 1) % 32
    const lead = this.picks[i][0]
    const current = this.selector.highlighted(i)
    if (frame === 0 && current !== lead) return this.selector.aim(i, lead)
    return frame >= 6 && frame < 10 && current === lead ? ACCEPT : 0
  }

  chooseHuman(i, raw) {
    const s = this.slots[i]
    const held = this.mem.lock(i)
    const picks = this.picks[i]
    if (held) {
      if (s.pending) {
        if (held === (this.lives === 1 ? s.pending : picks[0])) {
          picks.push(s.pending)
          this.alertTicks = 0
        } else this.warn(this.label(i) + '  •  Press K and choose again')
        s.pending = 0
      }
      return raw & CANCEL
    }
    if (s.pending) {
      if (--s.wait <= 0) {
        s.pending = 0
        this.selector.setLead(i)
        this.warn(this.label(i) + '  •  Choose an available toy')
      }
      return 0
    }
    if (picks.length === this.lives) {
      this.pop(i)
      this.selector.setLead(i)
    }
    const b = this.pressed[i]
    let out = raw & ~ACCEPT
    if (picks.length || ((raw & CANCEL) && !(b & CANCEL))) out &= ~CANCEL
    if ((b & CANCEL) && picks.length) {
      this.pop(i)
      return 0
    }
    if (raw & 15) s.advance = 0
    if (s.advance) {
      if (--s.advance >= 4) out = 1
      if (!s.advance && s.skips < 12 && this.busy(this.selector.highlighted(i))) {
        s.advance = 8
        s.skips++
      }
      return out
    }
    if (!(b & ACCEPT) || (b & CANCEL)) return out
    const toy = this.selector.highlighted(i)
    if (!toy || this.busy(toy)) {
      this.warn(this.label(i) + (toy ? '  •  That toy is already picked' : '  •  Wait for the list to open'))
      return out
    }
    if (picks.length < this.lives - 1) {
      picks.push(toy)
      this.alertTicks = 0
      if (!(raw & 15)) {
        s.advance = 8
        s.skips = 0
      }
      return 0
    }
    s.pending = toy
    s.wait = 40
    this.selector.setLead(i, picks[0])
    return ACCEPT
  }

  chooseToys(out) {
    for (let i = 0; i < 4; i++) {
      const s = this.slots[i]
      if (this.departed & (1 << i)) {
        // A ready player needs one K edge to cancel the lock, then another
        // after the exit animation to leave. The game releases the references.
        out[i] = this.mem.enabled(i) && (s.closing++ - 1) % 24 < 4 ? CANCEL : 0
      } else if (s.rolling) {
        out[i] = this.rollParty(i)
      } else if (!this.mem.enabled(i)) {
        if (s.joined) this.clearSeat(i)
      } else {
        s.joined = true
        if (this.computer(i)) {
          const held = this.mem.lock(i)
          if (held && this.mem.validToy(held)) {
            this.picks[i] = [held]
            s.pending = 0
          } else if (s.pending && --s.wait <= 0) s.pending = 0
        } else out[i] = this.chooseHuman(i, out[i])
      }
    }
    // Reserve human choices first. Wait for the game to acknowledge the
    // requested row before issuing the CPU's confirmation pulse.
    for (let i = 1; i < 4; i++) {
      if (!this.computer(i) || !this.mem.enabled(i) || this.mem.lock(i)) continue
      const s = this.slots[i]
      if (s.pending) {
        out[i] = s.wait <= 14 && s.wait >= 10 && this.selector.highlighted(i) === s.pending ? ACCEPT : 0
      } else if (out[i] & ACCEPT) {
        const toy = this.drawCpu(false)
        out[i] = this.selector.aim(i, toy)
        if (out[i]) {
          s.pending = toy
          s.wait = 18
        }
      }
    }
  }

  confirmParties() {
    let group = 0
    for (let i = 0; i < 4; i++) {
      if (this.slots[i].rolling) return this.warn(this.label(i) + '  •  Choosing a random party')
      if (!this.mem.enabled(i)) {
        if (this.computer(i)) return this.warn('Waiting for CPU')
        continue
      }
      if (this.departed & (1 << i)) return this.warn('Waiting for ' + this.label(i) + ' to leave')
      const toy = this.mem.lock(i)
      if (!this.mem.validToy(toy)) return this.warn(this.label(i) + ' needs to finish choosing')
      if (this.lives === 1) this.picks[i] = [toy]
      else if (!this.computer(i) && (this.picks[i].length !== this.lives || toy !== this.picks[i][0])) {
        return this.warn(this.label(i) + '  •  Choose the rest of your party')
      }
      group |= 1 << i
    }
    if (popcount(group) < 2 && !this.draft?.rivals) return this.warn('Invite a friend or add a CPU in Battle setup')
    this.joined = group
    if (!this.fillComputers()) return this.warn('Not enough available Pokémon')
    for (let i = 0; i < 4; i++) {
      this.party.set(i, this.picks[i][1], this.picks[i][2])
      this.wasBench[i] = this.party.bench[i]
    }
    this.phase = Entry
    this.frameNo = 0
    this.firstReady = 0
    this.accepted = false
    return true
  }

  selectStep(out) {
    if (this.draft) return confirmTeams(this, out)
    for (let i = 0; i < 4; i++) {
      if (this.departed & (1 << i)) {
        if (!this.slots[i].closing) {
          this.clearSeat(i)
          this.slots[i].closing = 1
        }
        // Ignore queued input from the old connection. Even an immediate
        // replacement must wait until the old controller is out of the list.
        if (this.mem.enabled(i) || !(this.guests & (1 << i))) continue
        this.departed &= ~(1 << i)
        this.slots[i].closing = 0
      }
      const s = this.slots[i]
      if (!this.computer(i) && (this.pressed[i] & RANDOM) && !s.rolling) {
        s.rolling = 180
        s.aimed = 0
        this.rejoin &= ~(1 << i)
      }
    }
    if (this.delay && --this.delay) return
    this.rejoin &= this.guests
    for (let i = 0; i < 4; i++) {
      out[i] = this.input[i] & ~START
      if (!(this.rejoin & (1 << i))) continue
      if (this.mem.enabled(i) || this.frameNo > 100) this.rejoin &= ~(1 << i)
      else out[i] = (this.frameNo - 10) % 40 < 5 ? ACCEPT : 0
    }
    this.bots.step(true, out)
    this.chooseToys(out)
    if ((this.pressed[0] & START) && !(this.input[0] & (ACCEPT | CANCEL))) this.confirmParties()
  }

  ringStep(out) {
    const active = this.mem.playing()
    if (active) this.started = true
    for (let i = 0; i < 4; i++) out[i] = this.input[i]
    this.bots.step(false, out, this.teamMode ? this.abilities.state : null)
    this.party.step(active)
    if (this.draft?.rivals) {
      setLastReserveGate(this.mem, this.scripts, this.draft.map, this.party.bench.some(Boolean))
    }
    if (this.draft) {
      this.clock ??= this.draft.coop ? new CoopClock(this.mem, this.draft) :
        new ArenaClock(this.mem, this.scripts, this.draft.map)
      this.clock.step(this.party)
      // Wait for the native finish script to pause the map AND stop its
      // countdown. A pause menu, hit stop, or reserve switch isn't a win.
      if (!this.result && this.started && !active && this.clock.frames !== null &&
          this.mem.arena() && !this.mem.word(this.mem.map() + 0x28)) {
        const live = []
        for (let i = 0; i < 4; i++) {
          if ((this.joined & (1 << i)) && (this.bots.alive(i) || this.party.bench[i])) live.push(i + 1)
        }
        if (this.draft.coop) {
          if (this.clock.stopped) this.result = this.clock.result(live.length)
        } else if (this.clock.stoppedAtZero || live.length <= 1) {
          const rivals = this.draft.rivals ? this.clock.rivalsAtZero ?? readRivals(this.mem).length : 0
          const winner = this.clock.stoppedAtZero ? this.clock.winner : live[0] || 0
          this.result = { winner, rivals, timed: this.clock.expired }
        }
      }
      if (this.result) {
        this.resultFrames++
        // A pending recoil KO can finish during the native post-hit pause.
        // Keep the standings in sync with the stage's delayed HP check.
        const seat = this.result.winner - 1
        if (this.resultFrames === RECOIL_FRAMES + 1 && seat >= 0 && !this.result.timed &&
            !this.party.bench[seat] && !this.bots.alive(seat)) {
          this.result.winner = 0
          this.clock.winner = 0
        }
        // An attack used to dismiss the message if the button was being
        // tapped as the last opponent fell. Only a fresh P1 confirmation
        // on the results screen should close the native message window.
        out.fill(0)
        if (this.acceptFrames > 0) {
          out[0] = ACCEPT
          this.acceptFrames--
        }
        return
      }
      // The campaign's pause menu is local. A connected guest cannot
      // interrupt another controller or leave the ring via that menu.
      if (this.draft.guests) for (let i = 0; i < 4; i++) out[i] &= ~START
    }
    for (let i = 0; i < 4; i++) {
      if (this.swapping[i]) this.swapping[i]--
      if (this.wasBench[i] !== this.party.bench[i]) {
        this.swapping[i] = 95
        this.wasBench[i] = this.party.bench[i]
      }
      let raw = out[i]
      if (raw & 2048) raw |= PROTECT
      if (raw & 1024) raw |= SPRINT
      if (active) raw &= ~(1024 | 2048)
      out[i] = active ? this.abilities.update(i, raw, this.bots.alive(i)) : raw
    }
  }

  step(pads = []) {
    this.frameNo++
    if (this.alertTicks) this.alertTicks--
    const out = [0, 0, 0, 0]
    for (let i = 0; i < 4; i++) {
      const raw = this.input[i] = pads[i] & 0x7fff
      this.pressed[i] = raw & ~this.last[i]
      if (!(raw & 15) || (raw & 15) !== (this.last[i] & 15)) this.repeat[i] = 0
      else if (++this.repeat[i] >= 18 && this.repeat[i] % 4 === 0) this.pressed[i] |= raw & 15
      this.last[i] = raw
    }
    if (this.draft && !this.accepted && this.guests !== this.draft.guests) {
      this.recover = 'The players changed. Check your teams.'
      return out
    }
    if (this.phase === Setup) {
      const b = this.pressed[0]
      if (b & 3) this.focus ^= 1
      if (b & 12) this.configure(this.focus, (b & 4) ? 1 : -1)
      if (b & (START | ACCEPT)) this.choose()
    } else if (this.phase === Select) this.selectStep(out)
    else if (this.phase === Entry) {
      const state = this.selector.entranceState?.() ?? null
      if (state === 2) this.accepted = true
      // RequestMapChange normalizes the first portal to the waiting room.
      // During its fade only, send the pending transition straight to the
      // selected ring. The ordinary map loader still performs all resets.
      if (this.draft && this.mem.mapID() === 1) {
        const pending = this.mem.session() + 0xc48
        if (this.mem.word(pending) === 0x10701) this.mem.write(pending, this.draft.id)
      }
      if (this.mem.arena()) {
        this.phase = Ring
        this.frameNo = 0
      } else if (!this.accepted && (this.joined & this.departed)) {
        this.phase = Select
        this.joined = this.delay = 0
        for (let i = 0; i < 4; i++) this.party.set(i)
        this.selectStep(out)
      } else if (!this.accepted && this.frameNo > 245 && this.mem.lock(0)) {
        this.phase = Select
        this.delay = 0
        this.warn('Press Enter to confirm your choices')
      } else if (!this.accepted && state === 1) {
        // A locked toy can precede the last entrance animation by many
        // frames. Wait for the real ready window and retry a missed edge.
        if (!this.firstReady) this.firstReady = this.frameNo
        if ((this.frameNo - this.firstReady) % 36 < 6) out[0] = START
      } else if (!this.accepted && state === null && this.frameNo >= 24 && this.frameNo < 30) {
        out[0] = START
      }
    } else this.ringStep(out)
    for (let i = 0; i < 4; i++) out[i] &= 8191 & ~RANDOM
    return out
  }

  toyStatus(t) {
    const m = this.mem
    if (!m.validToy(t)) return null
    const species = m.species(t)
    const moveIds = [m.word(t + 0x18), m.word(t + 0x1c)]
    return {
      species, name: this.names[species] ?? '?', moveIds,
      moves: moveIds.map(id => this.moves[id] ?? '-'),
      power: m.power(t), hp: m.word(t + 0x6c), maxHp: m.word(t + 0x54)
    }
  }

  // A cloneable, pointer-free snapshot for the HUD and remote guests.
  status() {
    const { phase, focus, lives, cpus, mask, joined, guests, roundIndex, started } = this
    const players = seats(i => {
      const leaving = phase === Select && (this.departed & (1 << i))
      const enabled = !leaving && this.mem.enabled(i)
      const cpu = this.computer(i)
      const rolling = !!this.slots[i].rolling
      const ready = enabled && !rolling && !!this.mem.lock(i) && (cpu || this.picks[i].length === lives)
      const activeToy = phase === Ring ? this.toyStatus(this.bots.toys[i].ppd) : null
      const alive = phase === Ring && this.bots.alive(i)
      const { shield, cooldown, energy, locked, sprinting } = this.abilities.state[i]
      return {
        enabled, cpu, label: this.label(i), ready, rolling,
        picks: this.picks[i].map(t => this.toyStatus(t)).filter(Boolean),
        highlight: phase === Select && enabled ? this.toyStatus(this.selector.highlighted(i)) : null,
        activeToy, hp: activeToy?.hp ?? 0, maxHp: activeToy?.maxHp ?? 0,
        alive, left: this.party.bench[i] + Number(alive), swapping: this.swapping[i],
        shield, cooldown, energy, locked, sprinting,
        guard: this.teamMode && alive ? guardMeter(this.abilities.state[i]) : undefined
      }
    })
    return {
      phase, focus, lives, cpus, mask, joined, guests, roundIndex,
      custom: !!this.draft, rivals: this.draft?.rivals || 0, arena: this.draft?.map || 2,
      result: this.resultFrames >= 45 ? this.result : null,
      clock: this.clock?.status() ?? null,
      coop: this.draft?.coop ? this.clock?.progress() : undefined,
      alert: this.alertTicks ? this.alert : '', started, active: this.mem.playing(),
      mapID: this.mem.mapID(), players
    }
  }
}
