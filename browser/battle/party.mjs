// Port of accelerator/party.h. Reserve references remain owned by the box
// until the Wii script actually requests a player change.
import { PLAYER } from './memory.mjs'

const FINISH = 0x1d001246
const DEFER = 0x1d001242
const SWITCH_FRAMES = 48
const GATE = 32 + 4 * 0x1235
const STAGES = ['battle_02', 'battle_04', 'battle_06', 'battle_08']

function isGate(mem, p) {
  const value = mem.word(p)
  return (value === DEFER || value === FINISH) &&
    mem.word(p - 12) === 0x19010002 && mem.word(p - 8) === 0x40000001 &&
    mem.word(p - 4) === 0x0d000000 && mem.word(p + 4) === 0x1b00007b
}

function findGates(mem, scripts) {
  function check(base) {
    return mem.word(base) === 0x706b1a20 && mem.word(base + 8) === 30124 &&
      isGate(mem, base + GATE)
  }
  const stages = STAGES.map(name => scripts[name])
  if (stages.every(check) && new Set(stages).size === 4) return stages.map(base => base + GATE)

  const gates = []
  for (const base of mem.find(0x706b1a20)) {
    if (check(base)) gates.push(base + GATE)
  }
  return gates.length === 4 ? gates : []
}

export class Party {
  constructor(mem, scripts = {}) {
    this.mem = mem
    this.gates = findGates(mem, scripts)
    this.bench = [0, 0, 0, 0]
    this.delay = [0, 0, 0, 0]
    this.reserve = [[], [], [], []]
    this.sent = [0, 0, 0, 0]
    this.gate(false)
  }

  gate(wait) {
    const target = wait ? DEFER : FINISH
    for (const p of this.gates) {
      if (this.mem.word(p) !== target && isGate(this.mem, p)) this.mem.write(p, target)
    }
  }

  set(i, second, third) {
    if (this.gates.length !== 4 || this.sent[i]) return
    const list = this.reserve[i]
    list.length = 0
    if (this.mem.validToy(second)) list.push(second)
    if (third !== second && this.mem.validToy(third)) list.push(third)
    this.bench[i] = list.length
    this.delay[i] = 0
  }

  request(player, next) {
    const m = this.mem
    if (m.word(player) !== PLAYER || !m.validToy(next) ||
        m.word(player + 0x30) || m.word(player + 0x34)) return false
    for (let i = 0; i < 4; i++) {
      const other = m.player(i)
      if (other && (m.word(other + 0x28) === next || m.word(other + 0x30) === next)) return false
    }
    m.write(next + 0x6c, m.word(next + 0x54))
    m.write(next + 0x70, 0)
    m.write(next + 0x74, 0)
    // NewPlayerPii consumes this shared_ptr at stage script PC 0x15bb.
    const ctrl = m.word(next + 4)
    m.write(ctrl + 4, m.word(ctrl + 4) + 1)
    m.write(player + 0x34, ctrl)
    m.write(player + 0x30, next)
    m.write(player + 4, m.word(player + 4) | 2)
    return true
  }

  step(active) {
    if (!active) return
    const m = this.mem
    let alive = 0
    let changing = false
    let hasBench = false
    for (let i = 0; i < 4; i++) {
      if (!m.enabled(i)) continue
      const player = m.player(i)
      const actor = m.word(player + 0x60)
      const toy = m.word(player + 0x28)
      if (this.sent[i]) {
        if (toy === this.sent[i] && m.word(actor + 0xfc) === toy) {
          this.sent[i] = this.delay[i] = 0
          this.reserve[i].shift()
          this.bench[i]--
        } else if (++this.delay[i] > 180) {
          this.bench[i] = this.sent[i] = 0
        } else {
          changing = true
          alive++
          continue
        }
      }
      if (!m.validToy(toy) || m.word(actor + 0xfc) !== toy) continue
      if (m.word(toy + 0x6c)) {
        alive++
        this.delay[i] = 0
        if (this.bench[i]) hasBench = true
        continue
      }
      if (!this.bench[i]) continue
      if (++this.delay[i] >= SWITCH_FRAMES) {
        const next = this.reserve[i][0]
        if (!this.request(player, next)) {
          this.bench[i] = 0
          continue
        }
        this.sent[i] = next
        this.delay[i] = 0
      }
      changing = true
      alive++
    }
    // A simultaneous KO still resolves as a draw once the last bench is empty.
    this.gate((hasBench && alive >= 2) || changing)
  }
}
