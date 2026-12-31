// Port of accelerator/abilities.h. Hook absolute PKC instruction indices in the
// unused CPlayerPii function, outside the base PvP patch at 0x346..0x361.
import { contactBranch, installProtect, protect, resetProtect } from './protect.mjs'

export const PROTECT = 8192
export const SPRINT = 16384
export const GUARD_FRAMES = 60
export const GUARD_CYCLE = 300
export const CAPACITY = 180
const HURT = 0x366, MOVE = 0x380, EFFECT = 0x3a0
const IMM = 0x40000000, J = 0x1c000000, JF = 0x1d000000, SELF = 0x27000000
const OFF = IMM | 127

function compatible(mem, header) {
  if (mem.word(header) !== 0x706b1a20 || mem.word(header + 8) !== 61272) return false
  const at = pc => mem.word(header + 32 + 4 * pc)
  return at(0x343) === (J | 0x421) && at(0x31b1) === 0x1a000a4c &&
    at(0x295b) === 0x1b0001de && at(0x295d) === 0x0a000044 &&
    at(0x37fc) === 0x1a001dc0 && at(0x35b9) === 0x19010003
}

function bind(mem, header, timed) {
  if (!compatible(mem, header)) {
    const candidates = [...mem.find(0x706b1a20)].filter(p => compatible(mem, p))
    if (candidates.length !== 1) return 0
    header = candidates[0]
  }
  const code = header + 32
  const at = pc => mem.word(code + 4 * pc)
  if (at(timed ? 0x31c5 : 0x31b0) === (J | HURT) && at(0x37fe) === (J | MOVE) &&
      at(0x295a) === (J | EFFECT)) return code
  if (at(0x31b0) !== SELF || at(0x37fe) !== 0x19ff0002 || at(0x295a) !== SELF ||
      at(HURT) !== 0x19010001 || at(HURT + 4) !== 0x19010001) return 0

  function emit(pc, ...words) {
    for (const word of words) mem.write(code + 4 * pc++, word)
  }
  function compare(base, enabled) {
    for (let i = 0; i < 4; i++) {
      const pc = base + 6 * i
      emit(pc, SELF, 0x1b0001de, OFF, 0x0b000000, JF | (pc + 6), J | enabled)
    }
  }

  if (timed) installProtect(mem, at, emit, HURT, EFFECT)
  compare(HURT, 0x35b9)

  // Multiply the walk step by 1.7. Native move dashes, collisions, wall and
  // status checks, and turning all retain their original behavior.
  compare(MOVE, MOVE + 26)
  emit(MOVE + 24, 0x19ff0002, J | 0x37ff, 0x19010001, 0x41000000, 0x3fd9999a,
    0x07000000, 0x0a010001, J | (MOVE + 24))

  // Slot 0x44 carries the native guard effect handle for the current player.
  compare(EFFECT, EFFECT + (timed ? 35 : 34))
  if (!timed) {
    // Quick mode keeps the original desktop rules and script layout.
    emit(HURT + 24, SELF, J | 0x31b1)
    emit(EFFECT + 24,
      0x19000044, 0x1b00003b, JF | 0x295e,
      0x19000044, 0x1b00004c, 0x1f000000,
      IMM, 0x0a000044, J | 0x295e, J | 0x295e,
      0x19000044, 0x1b00003b, JF | (EFFECT + 38), J | 0x295e,
      SELF, IMM | 581, IMM, 0x1b00003e, 0x0a000044, J | 0x295e)
    emit(0x31b0, J | HURT)
  }
  emit(0x37fe, J | MOVE)
  emit(0x295a, J | EFFECT)
  return code
}

function reset(state, down = false) {
  resetProtect(state)
  state.shield = state.cooldown = state.recovery = state.half = 0
  state.energy = CAPACITY
  state.locked = state.sprinting = false
  state.down = down
  return state
}

export class Abilities {
  constructor(mem, scripts = {}, timed = false) {
    this.mem = mem
    this.timed = timed
    this.code = bind(mem, scripts.CPlayerPii, timed)
    this.state = Array.from({ length: 4 }, () => reset({}))
    for (let i = 0; i < 4; i++) this.flags(i, false, false)
  }

  flags(i, guard, speed) {
    if (!this.code) return
    const slot = this.code + 4 * (2 + i * 6)
    if (guard && this.timed) this.mem.write(slot + 4 * (HURT + 3), contactBranch(this.state[i].shield))
    this.mem.write(slot + 4 * HURT, guard ? IMM | i : OFF)
    this.mem.write(slot + 4 * EFFECT, guard ? IMM | i : OFF)
    this.mem.write(slot + 4 * MOVE, speed ? IMM | i : OFF)
  }

  update(i, buttons, alive) {
    let raw = buttons & 8191
    const s = this.state[i]
    if (!s) return raw
    const down = !!(buttons & PROTECT)
    if (!alive) {
      reset(s, down)
      this.flags(i, false, false)
      return raw
    }
    let busy
    if (this.timed) {
      busy = protect(this.mem, i, s, down && !s.down, buttons)
    } else {
      if (s.cooldown) s.cooldown--
      if (s.shield) s.shield--
      if (down && !s.down && !s.cooldown) {
        s.cooldown = GUARD_CYCLE
        s.shield = GUARD_FRAMES
      }
      busy = s.shield > 0
    }
    s.down = down
    if (busy) raw &= ~(256 | 512)
    s.sprinting = !!((buttons & SPRINT) && (raw & 15) && !s.locked && !busy && s.energy)
    if (s.sprinting) {
      if (--s.energy === 0) s.locked = true
      s.recovery = 30
      s.half = 0
    } else if (s.recovery) {
      s.recovery--
    } else if (s.energy < CAPACITY && ++s.half >= 2) {
      s.half = 0
      if (++s.energy === CAPACITY) s.locked = false
    }
    this.flags(i, s.shield > 0, s.sprinting)
    return raw
  }
}
