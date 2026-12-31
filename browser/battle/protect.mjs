import { ACTOR } from './memory.mjs'
import { installGuardEffects } from './guard-effects.mjs'

// Times are game updates, including the press. There is no held auto-guard.
export const COVER = 24, PERFECT = 9, CYCLE = 180, FAST_CYCLE = 120
export const MISS_LAG = 12, BLOCK_LAG = 4
export const CUE_FRAMES = 30
const QUEUE = 6, ATTACK = 256 | 512, DASH = 16384
const HIT = 0x3ce, TIMED_HIT = 0x3de
const CONTACT = 0x7100, BLOCK = CONTACT + 1, PERFECT_BLOCK = CONTACT + 2
const IMM = 0x40000000, J = 0x1c000000, JF = 0x1d000000, SELF = 0x27000000

// Full-menu matches only. The original hit callback first checks that the
// defender can be hit and the generator is alive. Redirect its next word.
// Preserve the standard no-hit return, including status and recoil immunity.
export function installProtect(mem, at, emit, hurt, effect) {
  if (at(0x31c4) !== (JF | 0x35b9) || at(0x31c5) !== 0x1900005c ||
      at(0x295e) !== SELF || at(0x2960) !== 0x1b0001ca || at(0x2961) !== 0x0a000045 ||
      at(HIT) !== 0x280000f0 || at(TIMED_HIT) !== 0x42000009) {
    throw Error('Unexpected US guard script.')
  }
  installGuardEffects(mem, COVER)
  // The otherwise unread GetPadRelease copy in slot 45 is a per-actor
  // receipt. Only the first hit plays a cue, even for a multi-hit attack.
  function contact(pc, tag, particle, sound) {
    emit(pc, 0x19000045, JF | (pc + 3), J | 0x35b9,
      IMM | tag, 0x0a000045,
      SELF, IMM | particle, 0x19010000, 0x1b000197, 0x1b00003f, 0x1f000000, // toward generator
      SELF, IMM | sound, 0x1b000260, 0x1f000000, J | 0x35b9)
  }
  contact(HIT, BLOCK, 89, 44) // SE_BALL_BOUND_1
  contact(TIMED_HIT, PERFECT_BLOCK, 602, 94) // SE_KIRARI
  emit(hurt + 24, at(0x31c5), J | 0x31c6)
  emit(effect + 24,
    IMM, 0x0a000045, // clear receipt when the guard is down
    0x19000044, 0x1b00003b, JF | 0x2962,
    0x19000044, 0x1b00004c, 0x1f000000, IMM, 0x0a000044, J | 0x2962,
    0x19000044, 0x1b00003b, JF | (effect + 39), J | 0x2962,
    SELF, IMM | 581, IMM, 0x1b00003e, 0x0a000044, J | 0x2962)
  emit(0x31c5, J | hurt)
}

export function contactBranch(remaining) {
  return J | (remaining > COVER - PERFECT ? TIMED_HIT : HIT)
}

// CPii -> script instance -> typed actor variables. Read the move ID the
// game itself set, so a long attack cannot be made safe by mashing Protect.
function variables(mem, seat) {
  const actor = mem.word(mem.player(seat) + 0x60)
  if (mem.word(actor) !== ACTOR || !mem.word(actor + 0x14)) return 0
  const instance = mem.word(actor + 0x114)
  const table = mem.word(instance + 0x28)
  // This is a stack depth. The base locals stay put while executing an
  // attack, but the idle depth of 0x7d grows to 0x7e and then 0xf0.
  const depth = mem.word(instance + 0x24)
  return depth >= 0x72 && depth < 0x1000 && mem.valid(table) && mem.valid(table + 0x28c) ? table : 0
}

export function activeMove(mem, seat) {
  const table = variables(mem, seat)
  return table ? mem.word(table + 0x51 * 8 + 4) : null
}

export function canCounter(s) {
  return s.shield > 0 && s.result === PERFECT_BLOCK
}

export function resetProtect(s) {
  s.queued = s.lag = s.result = s.cue = s.commit = s.actions = 0
  s.cycle = CYCLE
}

export function protect(mem, i, s, pressed, buttons) {
  const actions = buttons & (ATTACK | DASH)
  let fresh = actions & ~s.actions
  // The second move is optional. An empty slot cannot spend a perfect
  // block or make the fighter wait as if they had started an attack.
  if (fresh & 512) {
    const actor = mem.word(mem.player(i) + 0x60)
    if (!mem.word(mem.word(actor + 0xfc) + 0x1c)) fresh &= ~512
  }
  s.actions = actions
  if (s.cooldown) s.cooldown--
  if (s.lag) s.lag--
  if (s.cue) s.cue--
  if (s.commit) s.commit--

  if (s.shield) {
    if (!s.result) {
      const receipt = mem.word(variables(mem, i) + 0x45 * 8 + 4)
      if (receipt === BLOCK || receipt === PERFECT_BLOCK) {
        s.result = receipt
        s.cue = CUE_FRAMES
        if (receipt === PERFECT_BLOCK) {
          s.cooldown -= CYCLE - FAST_CYCLE
          s.cycle = FAST_CYCLE
        }
      }
    }
    // A perfect block may be spent on a fresh attack or a real sprint.
    // Drop immunity on that very update. Waiting keeps the remaining cover.
    const dash = fresh & DASH && buttons & 15 && !s.locked && s.energy
    if (canCounter(s) && (fresh & ATTACK || dash)) s.shield = 0
    else if (--s.shield === 0) s.lag = !s.result ? MISS_LAG : s.result === BLOCK ? BLOCK_LAG : 0
  }

  // Buffer a single edge near the end of a move or cooldown. Holding
  // through a whole cooldown cannot trigger another activation.
  if (pressed && s.cooldown < QUEUE) s.queued = QUEUE
  if (s.queued) {
    s.queued--
    if (!s.cooldown && !s.commit && activeMove(mem, i) === 0) {
      s.shield = COVER
      s.cooldown = s.cycle = CYCLE
      s.queued = s.result = s.cue = 0
    }
  }
  // A move button can take two samples to reach the actor's script.
  const busy = !!(s.shield || s.lag || s.queued)
  if (!busy && (fresh & ATTACK)) s.commit = 3
  return busy
}

export function guardMeter(s) {
  const perfect = s.cue && s.result === PERFECT_BLOCK
  const title = perfect ? 'Perfect!' : s.cue ? 'Block!' : s.shield ? 'Protect!' :
    s.lag ? 'Open!' : s.cooldown ? 'Guard ' + Math.ceil(s.cooldown / 60) : 'Guard'
  return {
    title,
    fraction: s.shield ? s.shield / COVER : 1 - s.cooldown / s.cycle,
    gold: !!perfect, open: !!(s.lag && !s.result),
  }
}
