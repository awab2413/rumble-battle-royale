// Port of accelerator/bots.h. CPU players can observe actors and issue the
// same controller inputs as a guest. They never change HP or position.
import { ACTOR } from './memory.mjs'
import { PROTECT, SPRINT, GUARD_FRAMES } from './abilities.mjs'
import { activeMove, canCounter, COVER, CUE_FRAMES } from './protect.mjs'
import { canAttack } from './loadout.mjs'

const f = Math.fround
const MOVE2 = 256, MOVE1 = 512

class Toy {
  constructor() {
    this.ppd = this.hp = this.lock = this.x = this.z = 0
    this.enabled = false
  }

  read(m, i) {
    this.ppd = this.hp = this.lock = this.x = this.z = 0
    this.enabled = m.enabled(i)
    if (!this.enabled) return
    const player = m.player(i)
    this.lock = m.word(player + 0x30)
    const actor = m.word(player + 0x60)
    if (m.word(actor) !== ACTOR || !m.word(actor + 0x14)) return
    this.ppd = m.word(actor + 0xfc)
    this.x = m.float(actor + 0x30)
    this.z = m.float(actor + 0x38)
    if (this.ppd && Math.abs(this.x) < 100 && Math.abs(this.z) < 100) {
      const hp = m.word(this.ppd + 0x6c)
      if (hp && hp <= m.word(this.ppd + 0x54) && hp < 100000) this.hp = hp
    }
  }
}

function direction(dx, dz) {
  const x = Math.abs(dx), z = Math.abs(dz)
  if (f(x + z) < f(0.025)) return 0
  let mask = 0
  if (x > f(z * f(0.41421356))) mask |= dx > 0 ? 4 : 8
  if (z > f(x * f(0.41421356))) mask |= dz > 0 ? 1 : 2
  return mask
}

function distanceSquared(x, z) { return f(f(x * x) + f(z * z)) }

// CWaza's range switch at 0x1741. These shots travel away from the
// attacker. Leave a margin for movement during windup and flight.
const projectiles = new Set([5, 7, 10, 11, 15])
function attackProfile(moves, id) {
  if (!id || !canAttack({ first: id }, moves)) return null
  const { rangeType, rangeLength, cycleFrames } = moves.get(id)
  if (!Number.isInteger(rangeType) || !Number.isFinite(rangeLength) ||
      !Number.isInteger(cycleFrames) || cycleFrames < 0) return null
  const shot = projectiles.has(rangeType)
  // Dashes use their length for contact area. Ground traps can have a
  // negative offset. Close the gap before committing to either one.
  const reach = shot ? rangeLength * 0.85 : rangeType === 8 ? 1.65 :
    Math.min(2.4, Math.max(1.3, rangeLength))
  return { shot, reach: f(reach), cycleFrames }
}

class Brain {
  constructor(i) {
    this.seed = Math.imul(0x9e3779b9, i + 1) >>> 0
    this.target = -1
    this.join = this.choose = this.age = this.commitment = this.health = 0
    this.attack = this.lastMove = this.aim = this.guard = this.strafe = this.lastAttack = 0
  }

  random() {
    let v = this.seed
    v ^= v << 13
    v ^= v >>> 17
    v ^= v << 5
    this.seed = v >>> 0
    return this.seed
  }

  pick(i, toy) {
    if (toy.lock) {
      this.choose = 0
      return 0
    }
    if (!toy.enabled) {
      this.choose = 0
      const t = ++this.join - 6 - i * 4
      return t >= 0 && t % 40 < 5 ? MOVE2 : 0
    }
    const t = ++this.choose - 18
    return t >= 0 && t % 30 === 0 ? MOVE2 : 0
  }

  fight(i, memory, toys, moves, guards) {
    const me = toys[i]
    if (!me.hp) {
      this.target = -1
      this.health = 0
      return 0
    }
    // Draft parties keep the same two moves for a toy's entire life.
    // Look them up once per spawn, including when a reserve takes over.
    if (moves && this.active !== me.ppd) {
      this.active = me.ppd
      this.first = attackProfile(moves, memory.word(me.ppd + 0x18))
      this.second = attackProfile(moves, memory.word(me.ppd + 0x1c))
      this.attack = this.lastMove = this.strafe = this.lastAttack = this.health = this.guard = 0
      this.windup = this.reaction = 0
    }
    const draft = this.first || this.second
    const hurt = me.hp < this.health
    this.health = me.hp
    if (++this.age < 13 + i * 4) return 0
    if (!toys[this.target]?.hp || --this.commitment <= 0) {
      let best = 1e6, closest = -1
      for (let j = 0; j < 4; j++) {
        if (j === i || !toys[j].hp) continue
        const distance = distanceSquared(f(toys[j].x - me.x), f(toys[j].z - me.z))
        const score = j === this.target ? f(distance * f(0.72)) : distance
        if (score < best) {
          best = score
          closest = j
        }
      }
      this.target = closest
      this.commitment = 18 + this.random() % 24
    }
    if (this.target < 0) return 0
    const dx = f(toys[this.target].x - me.x)
    const dz = f(toys[this.target].z - me.z)
    const d = f(Math.sqrt(distanceSquared(dx, dz)))
    if (this.attack) this.attack--
    if (guards && draft) {
      // Notice a visible windup, never the opponent's controller. Commit
      // to a reaction with human-scale delay. A feint can draw a miss.
      const self = guards[i], enemy = guards[this.target]
      const windup = activeMove(memory, this.target)
      if (windup && !this.windup && !self.cooldown && d < f(4.6) && this.random() % 3 === 0) {
        this.reaction = 12 + this.random() % 9
      }
      this.windup = windup
      if (this.reaction && --this.reaction === 0 && !self.cooldown &&
          !self.commit && activeMove(memory, i) === 0) {
        this.lastMove = 0
        return PROTECT
      }
      // Do not burn a move during guard or recovery. A gold flash leaves
      // enough time to react and try a counter with the normal buttons.
      if (self.shield || self.queued || self.lag) {
        if (!canCounter(self) || self.cue > CUE_FRAMES - 10) return 0
        this.attack = this.strafe = 0
      }
      if (!this.lastMove && enemy.shield && enemy.shield <= COVER - 10) {
        return direction(-dz, dx)
      }
    } else {
      if (this.guard) this.guard--
      if (!this.guard && ((hurt && this.random() % 4 !== 0) ||
        (d < f(1.8) && this.age % 54 === 0 && this.random() % 5 === 0))) {
        this.guard = 340 + this.random() % 140
        if (draft) {
          this.lastMove = 0
          this.attack = Math.max(this.attack, GUARD_FRAMES)
        }
        return PROTECT
      }
    }
    if (this.lastMove) {
      this.lastMove--
      return this.aim | this.lastAttack
    }
    const first = this.first && d <= this.first.reach
    const second = this.second && d <= this.second.reach
    const inShotRange = (first && this.first.shot) || (second && this.second.shot)
    if (this.strafe && (d < f(2.3) || inShotRange)) {
      this.strafe--
      return i & 1 ? direction(-dz, dx) : direction(dz, -dx)
    }
    this.aim = direction(dx, dz)
    const inRange = draft ? first || second : d < (this.age % 101 < 50 ? f(2.1) : f(1.32))
    if (!this.attack && inRange) {
      // The first move is Wii button 2. Prefer close combat up close,
      // alternate comparable options and avoid firing out of reach.
      if (draft && (!first || !second)) this.lastAttack = first ? MOVE2 : MOVE1
      else if (draft && this.first.shot !== this.second.shot) this.lastAttack = this.first.shot ? MOVE1 : MOVE2
      else if ((!draft && !memory.word(me.ppd + 0x1c)) || this.random() % 5 === 0) this.lastAttack = MOVE2
      else this.lastAttack = this.lastAttack === MOVE2 ? MOVE1 : MOVE2
      this.lastMove = 8
      this.attack = 35 + this.random() % 23
      if (draft) {
        const move = this.lastAttack === MOVE2 ? this.first : this.second
        this.attack = Math.max(this.attack, move.cycleFrames)
      }
      this.strafe = this.random() % 4 === 0 ? 15 : 0
      return this.aim | this.lastAttack
    }
    if (inShotRange && d > f(2.1)) return 0
    if (d > f(4.1)) return this.aim | SPRINT
    return d > f(0.62) ? this.aim : 0
  }
}

export class Bots {
  constructor(memory, mask = 0) {
    this.mem = memory
    this.mask = mask & 14
    this.toys = Array.from({ length: 4 }, () => new Toy())
    this.brain = Array.from({ length: 4 }, (_, i) => new Brain(i))
  }

  alive(i) { return !!this.toys[i]?.hp }

  // Only the custom PvP setup opts in. Quick matches use the native
  // accelerator's fixed spacing, input sequence and random draws.
  useDraftMoves(moves) {
    this.moves = new Map(moves.map(move => [move.id, move]))
  }

  step(selecting, out, guards) {
    for (let i = 0; i < 4; i++) this.toys[i].read(this.mem, i)
    const arena = this.mem.arena()
    const active = arena && this.mem.playing()
    for (let i = 1; i < 4; i++) {
      if (!(this.mask & (1 << i))) continue
      const brain = this.brain[i]
      out[i] = active ? brain.fight(i, this.mem, this.toys, this.moves, guards) :
        selecting && !arena ? brain.pick(i, this.toys[i]) : 0
    }
  }
}
