// Co-op Survival runs in the original US v1 Battle Royale map. Only install
// while stopped at a fresh selector. The session restores that checkpoint
// before the next draft, including when the host cancels during an entrance.
import { configureArena, readRivals, rivalActors } from './index.mjs'
import { INT, GET, SET, NATIVE, CALL, JUMP, FALSE, TRUE, ADD, SUB, DROP, word, floatWord } from './pkc.mjs'

export const BOSSES = Object.freeze([
  { species: 150, name: 'Mewtwo', zoom: 1.3, size: 2.25 },
  { species: 483, name: 'Dialga', zoom: 1.1, size: 1.75 },
  { species: 484, name: 'Palkia', zoom: 1, size: 1.8 },
  { species: 487, name: 'Giratina', zoom: 1.1, size: 1.85 },
].map(Object.freeze))

export const WAVES = 3
const BOSS_WAVE = WAVES + 1
const HEALTH = [8, 14, 19, 24]
export function firstWave(players) {
  if (!Number.isInteger(players) || players < 1 || players > 4) throw RangeError('Choose one to four players.')
  return 2 + players * 2
}

const EQ = 0x0b000000, LT = 0x0e000000, FLOAT = 0x41000000
const ALIVE = GET(0x10002), ENEMIES = INT(256), COUNT = NATIVE(0x1aa)
const CLOCK = NATIVE(0x7b), EXTEND = NATIVE(0x79), DISPLAY = NATIVE(0xb4)
const PAUSE = NATIVE(0x6f), RESUME = NATIVE(0x70)
const WAIT = 0x279, WAVE = 0x27a, ACTOR = 0x10001
const CHECK = 0x1c08, INNER = 0x1c38, BOSS = 0x1c40, END = 0x1c86
const SPAWN = CALL(0x1b31), CONTINUE = JUMP(0x1242)
const increment = slot => [GET(slot), INT(1), ADD, SET(slot)]

// Reuse the two spawn lists. At four players the largest wave uses 7 of
// each list's 11 and 8 places. The six pools are visited once per run.
const loop = [
  ALIVE, FALSE(0x127b), // use the same last-reserve gate as Survival
  ENEMIES, COUNT, TRUE(0x1236), // live actors, including KO animations
  GET(WAVE), INT(WAVES), EQ, TRUE(0x1281), // all waves and the boss cleared
  ...increment(WAIT), GET(WAIT), INT(96), LT, TRUE(0x1242),
  INT(0), SET(WAIT), ...increment(WAVE),
  INT(60), CLOCK, SUB, EXTEND, DROP, // refill the Wii timer for this wave
  GET(WAVE), INT(WAVES), EQ, TRUE(BOSS),
  ...increment(0x276), ...increment(0x277), SPAWN, DROP, CONTINUE,
]

function bossWave({ species, zoom, size }, guards) {
  const scale = factor => [GET(ACTOR), FLOAT, floatWord(factor), NATIVE(0x195), DROP]
  return [
    // Use the stage's special guest path. The native constructor picks
    // the model, personality, moves, attacks and AI. 13 is the game's
    // Battle Royale entrance with the Pokémon's own title and category.
    INT(4), INT(0), INT(species), INT(species), 0x280001ff, 1, 0x28000217, 1,
    INT(1), INT(1), INT(40), INT(0), INT(0), INT(0), INT(0), INT(0), INT(0), INT(1), INT(0),
    CALL(0x16fc), SET(ACTOR), ...scale(zoom),
    GET(ACTOR), INT(13), CALL(0x344), DROP,
    // The entrance ends on black. Resize while hidden and use the game's
    // own fade back into the live arena before restoring player control.
    PAUSE, DROP, ...scale(size),
    ...(guards ? [
      INT(0), SET(WAVE), INT(guards), SET(0x276), INT(0), SET(0x277),
      SPAWN, DROP, INT(WAVES), SET(WAVE),
    ] : []),
    INT(0), INT(28), CALL(3), DROP, RESUME, DROP, CONTINUE,
  ]
}

function check(valid) {
  if (!valid) throw Error('Unexpected US co-op scripts. Rebuild the browser files.')
}

export function configureCoop(mem, scripts, { map, rivals, boss }, players) {
  const champion = BOSSES.find(b => b.species === boss)
  if (!champion || rivals !== firstWave(players)) throw RangeError('Invalid co-op rules.')
  const stage = scripts['battle_0' + map]
  const { CPlayerPii: player, CWaza: move, CEnemyPii: enemy, CEvent_guest_appear: scene } = scripts
  const guards = map === 4 ? 3 : map === 6 ? 2 : 0
  const finale = bossWave(champion, guards)
  const at = (base, pc) => mem.word(word(base, pc))
  const edits = []
  const put = (base, pc, ...code) => code.forEach((value, i) => edits.push([word(base, pc + i), value]))
  function replace(base, pc, before, value) {
    check(at(base, pc) === before)
    put(base, pc, value)
  }
  for (const [base, bytes] of [[stage, 30124], [player, 61272], [move, 27304], [enemy, 76744], [scene, 11244]]) {
    check(mem.word(base) === 0x706b1a20 && mem.word(base + 8) === bytes)
  }

  // Restore the original targeting and hurt filters for teammates. Leave
  // the reserve hook, Protect, sprint and the native enemy hit path alone.
  replace(player, 0x2b5c, JUMP(0x346), ENEMIES)
  replace(player, 0x31cd, JUMP(0x350), GET(0x5d))
  replace(move, 0x131c, JUMP(0x346), NATIVE(0x60))
  replace(move, 0x15cc, JUMP(0x34f), ENEMIES)
  check(at(player, 0x38ec) === JUMP(0x359))

  // Only the special Battle Royale champion takes this multiplier. The
  // stock HP calculation still applies the rank and player-count bonuses.
  check(at(enemy, 0xccc) === FALSE(0xd1c) && at(enemy, 0xcd1) === GET(0x10005) &&
    at(enemy, 0xcd2) === FLOAT && at(enemy, 0xcd5) === SET(0x10005))
  replace(enemy, 0xccd, GET(0x10004), JUMP(0xcd1))
  replace(enemy, 0xcd3, floatWord(3), floatWord(HEALTH[players - 1]))
  // Shorten the five waits in the entrance without changing its animation.
  for (const [pc, before, after] of [[0x9d3, 85, 28], [0x9f7, 30, 15], [0xa20, 120, 150],
    [0xac2, 480, 324], [0xacb, 60, 20]]) replace(scene, pc, INT(before), INT(after))

  // All four rank scripts have the same unused campaign spawn tail. Check
  // the entire destination against the untouched copy in a different rank.
  const other = scripts[map === 2 ? 'battle_04' : 'battle_02']
  check(other !== stage && at(stage, END) === NATIVE(0x26a) && at(stage, CHECK - 1) === 0x2e000000)
  for (let pc = CHECK; pc < END; pc++) check(at(stage, pc) === at(other, pc))
  check(CHECK + loop.length <= INNER && INNER + 4 <= BOSS && BOSS + finale.length <= END)
  check(at(stage, 0x11c5) === GET(0x236) && at(stage, 0x11c8) === DISPLAY &&
    at(stage, 0x123d) === ALIVE && at(stage, 0x124e) === 0x43000002 &&
    at(stage, 0x1a1b) === SET(WAVE) && at(stage, 0x1bbb) === GET(0xff001b))
  replace(stage, 0x1a1a, INT(60), INT(0))
  replace(stage, 0x1232, ALIVE, JUMP(CHECK))
  replace(stage, 0x1b6b, GET(0xff001b), GET(WAVE))
  replace(stage, 0x1b92, GET(0xff001b), GET(WAVE))
  put(stage, 0x1bbb, JUMP(INNER))
  put(stage, INNER, GET(WAVE), INT(3), ADD, JUMP(0x1bbc))
  put(stage, CHECK - 1, JUMP(END), ...loop)
  put(stage, BOSS, ...finale)
  put(stage, 0x11c5, ENEMIES, COUNT, JUMP(0x11c8))
  put(stage, 0x123d, ENEMIES, COUNT, DISPLAY, DROP, CONTINUE)
  put(stage, 0x1a23, INT(0), SET(0x10002), JUMP(0x1281)) // timeout always loses

  // Use the same in-game message window as PvP. Only replace the eight
  // characters in this map's winner string, preserving its terminator.
  replace(stage, 0x124f, GET(0x10003), JUMP(0x1254))
  const pair = (text, i) => text.charCodeAt(i) * 65536 + text.charCodeAt(i + 1)
  for (let i = 0; i < 8; i += 2) {
    replace(stage, (30124 + 8) / 4 + i / 2, pair('P{1} WON', i), pair('VICTORY!', i))
  }
  const arena = configureArena(mem, scripts, { map, rivals, pools: [0, 3] })
  for (const [address, value] of edits) mem.write(address, value)
  return { ...arena, coop: true, boss, guards }
}

// The game owns the clock and enemy actors. Observe a cleared field followed
// by a new spawn to advance the HUD. A KO animation keeps the native counter
// nonzero for a moment, and the boss entrance pauses without stopping it.
export class CoopClock {
  constructor(mem, { id, rivals, boss, guards }) {
    this.mem = mem
    this.id = id
    this.frames = null
    this.expired = this.stopped = false
    this.boss = BOSSES.find(item => item.species === boss)
    this.wave = 1
    this.guards = guards
    this.remaining = this.initial = rivals
    this.hp = this.maxHp = 0
    this.between = false
  }

  step() {
    const { mem } = this
    const map = mem.map()
    if (this.stopped || !mem.arena() || mem.word(mem.word(map + 12)) !== this.id) return
    const step = mem.word(map + 0x28) | 0
    const frames = mem.word(map + 0x24) | 0
    if (step === 0 && this.frames !== null && !mem.playing()) {
      this.stopped = true
      this.frames = Math.max(0, frames)
      // A last-tick KO counts only if the script released the final actor
      // before testing the clock. Never turn a timeout into a victory.
      this.expired = !this.frames && (this.wave !== BOSS_WAVE || [...rivalActors(mem)].length > 0)
      return
    }
    if (step !== -1) return
    this.frames = Math.max(0, frames)
    const rivals = readRivals(mem)
    if (this.between && rivals.length) {
      this.wave++
      this.between = false
    }
    this.remaining = rivals.length
    if (this.wave === BOSS_WAVE) {
      const boss = rivals.find(v => v.species === this.boss.species)
      this.hp = boss?.hp ?? 0
      if (boss) this.maxHp = boss.maxHp
    } else if (!this.remaining && !rivalActors(mem).next().value) {
      this.between = true
    }
  }

  status() {
    return this.frames === null ? null : { seconds: Math.ceil(this.frames / 60), expired: this.expired }
  }

  progress() {
    const { wave, remaining, hp, maxHp, between } = this
    return { wave, remaining, hp, maxHp, between, boss: this.boss.name, final: wave === BOSS_WAVE }
  }

  result(survivors) {
    const cleared = !!survivors && !this.expired && this.wave === BOSS_WAVE && !this.remaining
    const rounds = Math.min(this.wave - 1, WAVES)
    const total = this.initial * WAVES + WAVES * (WAVES - 1) + this.guards + 1
    const spawned = this.wave === BOSS_WAVE ? total :
      this.initial * (rounds + 1) + rounds * (rounds + 1)
    return { winner: 0, cleared, timed: this.expired, wave: this.wave,
      rivals: this.remaining, defeated: spawned - this.remaining, total }
  }
}
