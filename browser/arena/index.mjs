// WPSE01 v1. The arena asset number is NOT the last byte of a map ID.
// StageDescData selects a different stage/battle/NN.arc for each normal rank.
export const ARENAS = Object.freeze([
  { map: 2, rank: 'C', name: 'Rank C', id: 0x00010702, minLevel: 36, rivalHP: 1.5 },
  { map: 4, rank: 'S', name: 'Rank S', id: 0x00040702, minLevel: 39, rivalHP: 2 },
  { map: 6, rank: 'A', name: 'Rank A', id: 0x00030702, minLevel: 38, rivalHP: 1.8 },
  { map: 8, rank: 'B', name: 'Rank B', id: 0x00020702, minLevel: 37, rivalHP: 1.65 },
].map(Object.freeze))

export const MAX_RIVALS = 19
const ENEMY_VTABLE = 0x803a16d0
const defaultPools = [0, 0]
const validPool = n => Number.isInteger(n) && n >= 0 && n < 6

// Draw two of this rank's six built-in enemy pools without replacement.
// The host chooses sources only. The native game still rolls every fighter.
export function rivalPools(random = Math.random) {
  function draw(count) {
    const sample = random()
    if (!Number.isFinite(sample) || sample < 0 || sample >= 1) throw RangeError('Invalid random sample.')
    return Math.floor(sample * count)
  }
  const first = draw(6), next = draw(5)
  return [first, next >= first ? next + 1 : next]
}

export function destination(map) {
  const arena = ARENAS.find(a => a.map === map)
  if (!arena) throw RangeError('Unknown battle arena.')
  return arena.id
}

// Mirror the fighter prefix of BWorld::CountObjects(256). The stage's
// finish check counts even a KO animation until its actor is released.
function* rivalActors(mem) {
  if (!mem.arena()) return
  const world = mem.word(mem.map() + 0x40)
  const entries = mem.word(world + 0x58)
  if (!mem.valid(world) || !mem.valid(entries)) return
  const visited = new Set()
  let node = mem.word(world + 0x64)
  while (node && visited.size < MAX_RIVALS + 4) {
    const offset = node - entries
    if (offset < 0 || offset >= 1024 * 16 || offset % 16 || visited.has(node)) break
    visited.add(node)
    const flags = mem.word(node)
    if (!(flags & 0x180)) break
    if (flags & 256) yield mem.word(node + 8)
    const next = mem.word(node + 4) >>> 16
    node = next ? entries + (next - 1) * 16 : 0
  }
}

// Only expose living rivals to the HUD. The personal-data pointer is local
// to the host and must stay off the wire.
export function readRivals(mem) {
  const rivals = []
  for (const actor of rivalActors(mem)) {
    if (mem.word(actor) === ENEMY_VTABLE && mem.word(actor + 0x14)) {
      const ppd = mem.word(actor + 0xfc)
      const hp = mem.word(ppd + 0x6c), maxHp = mem.word(ppd + 0x54)
      const x = mem.float(actor + 0x30), z = mem.float(actor + 0x38)
      if (hp && hp <= maxHp && maxHp < 100000 && Math.abs(x) < 100 && Math.abs(z) < 100) {
        rivals.push({ ppd, hp, maxHp, x, z, species: mem.species(ppd), power: mem.power(ppd) })
      }
    }
  }
  return rivals
}

// PKC code-word addresses. The selector and PvP patches are already installed.
// These changes must run on the selector, before the game loads the next map.
const INT = n => 0x40000000 | n
const GET = n => 0x19000000 | n
const SET = n => 0x0a000000 | n
const NATIVE = n => 0x1b000000 | n
const CALL = pc => 0x1a000000 | pc
const JUMP = pc => 0x1c000000 | pc
const FALSE = pc => 0x1d000000 | pc
const TRUE = pc => 0x24000000 | pc
const ADD = 0x05000000, SUB = 0x06000000, GT = 0x0d000000
const DROP = 0x1f000000, RETURN = 0x1e000000
const IS_PLAYER = NATIVE(0x221), COUNT = NATIVE(0x1aa)
const STOP_TIMER = NATIVE(0x7a), DISPLAY = NATIVE(0xb4)
const ENEMIES = INT(256), ALIVE = GET(0x10002)
const FINISH = FALSE(0x1281), RESERVE = FALSE(0x1242)
const word = (base, pc) => base + 32 + 4 * pc
const floatWord = value => new Uint32Array(new Float32Array([value]).buffer)[0]

// CEnemyPii's own HP calculation runs at spawn (0x2642 → 0xd7f → 0xc8b
// → 0xc10). In the campaign, opponents take double HP and a co-op bonus.
// In a free-for-all the players also fight each other. Keep a smaller bonus
// and preserve the game's species, level, bonus and rounding calculations.
const PLAYER_COUNT_HP = [
  [0xc72, 1.5, 1.1], // two players
  [0xc6c, 1.8, 1.2], // three players
  [0xc66, 2, 1.3], // four players
]

const TIMER_START = 0x1a22, SCORE = 0x1a31
const OVERTIME = 50, FPS = 60
const TIMER_HOOK = JUMP(TIMER_START + 1)
const RESULT = 0x124c, SETTLE = JUMP(0x1a39)
export const RECOIL_FRAMES = 32
const timed = [INT(0), GT, TRUE(0x123d), TIMER_HOOK]
const unlimited = [INT(10), 0x0e000000, FALSE(0x123d), INT(50)]

// In a custom match, a private stage variable initialized to 0 at 0x1a19
// records the extension. Run this after the stock KO and reserve checks.
// If the worker misses a frame the game still ends, even on an exact tie.
// Slot 0 uses the private KO/draw path. Never invoke the campaign result.
function clockScript(leader = 0) {
  return [
    JUMP(0x1a52), // skip this block if the old wave handler is ever called
    GET(0x279), TRUE(0x1a2b),
    INT(1), SET(0x279), INT(OVERTIME), NATIVE(0x79), DROP, JUMP(0x123d),
    // 1a2b. A surviving CPU prevents a player win at the deadline.
    ENEMIES, COUNT, FALSE(SCORE),
    INT(0), SET(0x10002), JUMP(0x1a35),
    // 1a31. The only score word updated by the worker is a single integer.
    INT(leader), SET(0x10003), GET(0x10003), SET(0x10002),
    // A normal knockout leaves the player scan index at 4. Mark an
    // actual timeout with 0 so its published score is never rejudged.
    INT(0), SET(0x10000), STOP_TIMER, JUMP(0x1247),
    // 1a39. The winner of a last-life exchange can have one HP while
    // Double-Edge's recoil is pending. Let the original attack finish
    // during the pause, then ask the same native actor for its final HP.
    ALIVE, FALSE(0x1253), GET(0x10000), FALSE(0x124e),
    INT(RECOIL_FRAMES), SET(0x10000),
    NATIVE(0x288), DROP, GET(0x10000), INT(1), SUB, SET(0x10000), GET(0x10000), TRUE(0x1a3f),
    GET(0x10003), INT(1), SUB, NATIVE(0x220), NATIVE(0x227), JUMP(0x124d),
  ]
}

function leaderOf(mem, party) {
  let winner = 0, bestLives = 0, bestHP = 0, bestMax = 1
  for (let i = 0; i < 4; i++) {
    if (!mem.enabled(i)) continue
    const toy = mem.word(mem.player(i) + 0x28)
    const hp = mem.word(toy + 0x6c), max = mem.word(toy + 0x54)
    // While a replacement is pending it is already counted on the bench.
    // Compare it at full HP, without counting the outgoing toy a second time.
    const live = !party.sent[i] && hp > 0 && hp <= max && max < 100000
    const lives = party.bench[i] + Number(live)
    if (!lives) continue
    const current = live ? hp : 1, total = live ? max : 1
    const order = lives - bestLives || current * bestMax - bestHP * total
    if (order > 0) {
      winner = i + 1
      bestLives = lives
      bestHP = current
      bestMax = total
    } else if (!order) winner = 0
  }
  return winner
}

// One per custom match. Read the Wii clock, never a wall clock or browser
// refresh rate. No HP, player, pause, timer or save fields are written.
export class ArenaClock {
  constructor(mem, scripts, map) {
    this.mem = mem
    this.base = scripts['battle_0' + map]
    this.id = destination(map)
    this.frames = null
    this.overtime = this.expired = this.stoppedAtZero = false
    this.rivalsAtZero = null
    this.winner = 0
  }

  step(party) {
    const { mem, base } = this
    const map = mem.map()
    if (this.stoppedAtZero || !mem.arena() || mem.word(mem.word(map + 12)) !== this.id ||
        mem.word(word(base, 0x123a)) !== TIMER_HOOK) return
    const frames = mem.word(map + 0x24) | 0
    const step = mem.word(map + 0x28) | 0
    const score = word(base, SCORE)
    if (step === 0 && this.frames !== null && frames <= 0) {
      // CGameMap decrements before the world update. A KO can therefore
      // stop the timer at zero even though the timer branch never ran.
      // Match the stage's enabled, actor ID and HP checks at 0x1206. The
      // reserve gates already deferred the finish if a swap was pending.
      let alive = 0, last = 0
      for (let i = 0; i < 4; i++) {
        if (!mem.enabled(i)) continue
        const actor = mem.word(mem.player(i) + 0x60)
        if (mem.word(actor + 0x14) && mem.word(mem.word(actor + 0xfc) + 0x6c) > 0) {
          alive++
          last = i + 1
        }
      }
      this.rivalsAtZero = [...rivalActors(mem)].length
      this.stoppedAtZero = true
      this.expired = alive > 1 || (alive === 1 && this.rivalsAtZero > 0)
      // Only genuine timeouts consume the same published score used by
      // the Wii message. Recomputing HP now could contradict that text.
      this.winner = !this.expired ? last : this.rivalsAtZero ? 0 : mem.word(score) - INT(0)
      this.frames = 0
      return
    }
    if (step !== -1 || !mem.playing()) return
    // If the last player has a spare toy they still win after recoil.
    // The slot scan must never turn such a win into a draw.
    const gate = word(base, RESULT)
    const before = mem.word(gate), after = party.bench.some(Boolean) ? ALIVE : SETTLE
    if (before !== after && (before === ALIVE || before === SETTLE) &&
        mem.word(gate + 4) === FALSE(0x1253) && mem.word(word(base, 0x1a39)) === ALIVE) {
      mem.write(gate, after)
    }
    if (this.frames !== null && frames - this.frames > 30 * FPS) this.overtime = true
    this.frames = Math.max(0, frames)
    if (frames > 5 * FPS || frames <= 0) return
    const current = mem.word(score)
    const leader = INT(leaderOf(mem, party))
    if (current !== leader && current >= INT(0) && current <= INT(4) &&
        mem.word(score + 4) === SET(0x10003)) mem.write(score, leader)
  }

  status() {
    if (this.frames === null) return null
    return {
      seconds: Math.ceil(this.frames / FPS), overtime: this.overtime,
      expired: this.expired, winner: this.winner,
    }
  }
}

// The ordinary party gate can defer a win during a swap. With one player
// and a bench it must also defer a sudden KO on the very next Wii frame,
// while still allowing that player to win when the final CPU goes down.
export function setLastReserveGate(mem, scripts, map, wait) {
  const base = scripts['battle_0' + map]
  const gate = word(base, 0x127c)
  const current = mem.word(gate)
  const next = wait ? RESERVE : FINISH
  if (current !== next && (current === FINISH || current === RESERVE) &&
      mem.word(gate - 4) === ALIVE && mem.word(gate + 4) === ENEMIES &&
      mem.word(gate + 8) === COUNT) mem.write(gate, next)
}

// The exact src/patch_stage.py layout, including both accepted states of
// Party's reserve gate. Disabled rounds restore every changed word.
function stageEdits(minLevel, rivals, wait, pools) {
  const first = Math.max(Math.ceil(rivals / 2), rivals - 8)
  const second = rivals - first
  const [outer, inner] = pools
  const waveIndex = GET(0xff001b)
  const waveZero = [waveIndex, INT(0), 0x0b000000, FALSE(0x1c07)]
  const intro = [
    IS_PLAYER, INT(1), IS_PLAYER, ADD, INT(2), IS_PLAYER, ADD, INT(3), IS_PLAYER, ADD,
    INT(1), GT, FALSE(0x1281), INT(0), RETURN, GET(0x10000), CALL(0x422), RETURN,
    0x2e000000, GET(0x20f), DROP, INT(0), RETURN,
  ]
  const wave = [
    // 1272. Suppress the campaign preview, including with just one player.
    RETURN,
    // 1273. Two existing spawn lists have 11 and 8 registered positions.
    // Let the stock first-wave function choose species, moves and AI. It
    // expects wave zero. Install marker 77 only after it has returned.
    INT(first), SET(0x276), INT(second), SET(0x277),
    CALL(0x1b31), DROP, INT(77), JUMP(0x11c4),
    // 127b. Party's finish gate only reaches here with zero or one survivor.
    // No player means KO. One survivor must also beat the native rivals.
    ALIVE, wait ? RESERVE : FINISH, ENEMIES, COUNT, FINISH, JUMP(0x1236),
    // 1281. Resume the private result and normal Terminal return.
    STOP_TIMER, JUMP(0x1247),
    // 1283. Count every surviving opponent except the last winner.
    INT(1), SUB, DISPLAY, DROP, INT(0), RETURN,
  ]
  return [
    [0x11c0, [INT(1)], [INT(0)]],
    [0x11c3, [INT(77)], [JUMP(0x1273)]],
    [0x11c6, [INT(1), SUB], [INT(rivals - 1), ADD]],
    [0x123e, [INT(1), SUB, DISPLAY, DROP], [ENEMIES, COUNT, ADD, JUMP(0x1283)]],
    [0x1246, [STOP_TIMER], [JUMP(0x127b)]],
    [0x1272, intro, wave],
    // The first wave picks near the bottom of the stock range. Raise
    // its floor with rank, keeping the level picker and AI in the game.
    [0x1b33, [INT(1), NATIVE(0x26d)], [INT(minLevel), JUMP(0x1b35)]],
    [0x1b36, [INT(2), NATIVE(0x26d)], [INT(40), JUMP(0x1b38)]],
    // 0x1a80 maps slots 0–5 to normal stages in the selected rank. The
    // original picker 0x1ac3 filters out special rows and caps its table at
    // 32 entries. Refill that same table between the two complete spawn
    // loops. The private match only calls this function once at wave zero.
    [0x1b6b, [waveIndex], [outer ? INT(outer) : waveIndex]],
    [0x1bbb, waveZero, outer === inner ? waveZero :
      [INT(inner), CALL(0x1ac3), SET(0x10002), JUMP(0x1bbf)]],
  ].map(([pc, base, active]) => [pc, rivals ? active : base])
}

function check(valid) {
  if (!valid) throw Error('Unexpected US arena scripts. Rebuild the browser files.')
}

export function configureArena(mem, scripts, rules) {
  const { map = 2, rivals = 0, pools = defaultPools } = rules ?? {}
  const id = destination(map)
  if (!Number.isInteger(rivals) || rivals < 0 || rivals > MAX_RIVALS) {
    throw RangeError('Choose between 0 and 19 native rivals.')
  }
  if (!Array.isArray(pools) || pools.length !== 2 || !validPool(pools[0]) || !validPool(pools[1])) {
    throw RangeError('Choose two native rival pools from this rank.')
  }
  if (mem.arena?.()) throw Error('Choose an arena before entering battle.')

  const changes = []
  function plan(base, pc, before, after) {
    check(before.length === after.length)
    for (let i = 0; i < before.length; i++) {
      const address = word(base, pc + i)
      check(mem.word(address) === before[i])
      if (before[i] !== after[i]) changes.push([address, after[i]])
    }
  }

  const lobby = scripts.battle_01
  check(mem.word(lobby) === 0x706b1a20 && mem.word(lobby + 8) === 29760 &&
    mem.word(word(lobby, 0x1b47)) === NATIVE(0xeb))
  // When the stock lobby runs, hand ChangeMap the same full ID as a direct
  // selector-to-arena transition. The ordinary Rank C path stays untouched.
  const current = mem.word(word(lobby, 0x1b40))
  const custom = ARENAS.find(a => current === INT(a.id))
  const standard = [NATIVE(0x5c), NATIVE(0xe5)]
  const override = target => [INT(target), JUMP(0x1b47)]
  plan(lobby, 0x1b40, custom ? override(custom.id) : standard, map === 2 ? standard : override(id))

  const seen = new Set([lobby])
  // All five US battle scripts share this inactive wave routine. Restore
  // from the untouched lobby copy, after checking both copies in memory.
  const original = clockScript().map((_, i) => mem.word(word(lobby, TIMER_START + i)))
  check(original[0] === ENEMIES && original[1] === COUNT && original[7] === NATIVE(0x7b))

  // The four rank backgrounds normally also change incoming player damage.
  // In custom play use rank B (0.28) for all of them, including NPC attacks.
  const player = scripts.CPlayerPii
  check(mem.word(player) === 0x706b1a20 && mem.word(player + 8) === 61272)
  const p = pc => mem.word(word(player, pc))
  const uniform = p(0x3311) === floatWord(0.28)
  for (const [pc, factor] of [[0x3311, 0.26], [0x3344, 0.28], [0x3352, 0.30], [0x3360, 0.32]]) {
    check(p(pc - 4) === NATIVE(0x5f) && p(pc - 3) === FALSE(pc + 4) &&
      p(pc - 2) === GET(0x10007) && p(pc - 1) === 0x41000000 &&
      p(pc + 1) === 0x07000000 && p(pc + 2) === SET(0x10007))
    plan(player, pc, [floatWord(uniform ? 0.28 : factor)], [floatWord(rules ? 0.28 : factor)])
  }
  seen.add(player)
  // The stock KO callback decrements the campaign counter and starts a
  // campaign event when it reaches zero. The arena tick now owns both the
  // counter and finish condition. Keep the regular death animation. Skip
  // campaign +5 second drops so every match has the same finite time budget.
  const enemy = scripts.CEnemyPii
  if (rivals || enemy !== undefined) {
    const at = pc => mem.word(word(enemy, pc))
    check(mem.word(enemy) === 0x706b1a20 && mem.word(enemy + 8) === 76744 &&
      at(0x3c46) === FALSE(0x3c59) && at(0x3c47) === NATIVE(0xb5) &&
      at(0xc79) === 0x4c04fffd && at(0xc7a) === 0xfff7fffd && at(0xc7b) === 0xffebfff1 &&
      at(0xc7c) === NATIVE(0x5f) && at(0xc7d) === FALSE(0xc83) && at(0x2642) === CALL(0xd7f))
    const active = at(0x3c45) === INT(0)
    plan(enemy, 0x3c45, [active ? INT(0) : NATIVE(0x5f)], [rivals ? INT(0) : NATIVE(0x5f)])
    check(at(0x3c6b) === FALSE(0x3ce7) && at(0x3c88) === INT(102) && at(0x3ce7) === 0x41000000)
    plan(enemy, 0x3c68, [active ? JUMP(0x3ce7) : GET(0x10001)], [rivals ? JUMP(0x3ce7) : GET(0x10001)])
    // Rank C uses the original path through the lobby. Any other active
    // rank is recorded there as the previous ChangeMap destination.
    const previousHP = (custom ?? ARENAS[0]).rivalHP
    const nextHP = ARENAS.find(a => a.map === map).rivalHP
    for (const [pc, stock, tuned, prior = tuned] of [[0xc80, 2, nextHP, previousHP], ...PLAYER_COUNT_HP]) {
      check(at(pc - 2) === GET(0x10004) && at(pc - 1) === 0x41000000 &&
        at(pc + 1) === 0x07000000 && at(pc + 2) === SET(0x10004))
      plan(enemy, pc, [floatWord(active ? prior : stock)], [floatWord(rivals ? tuned : stock)])
    }
    seen.add(enemy)
  }
  for (const arena of ARENAS) {
    const base = scripts['battle_0' + arena.map]
    const at = pc => mem.word(word(base, pc))
    check(!seen.has(base) && mem.word(base) === 0x706b1a20 && mem.word(base + 8) === 30124 &&
      at(0x1573) === CALL(0x11bd) && at(0x15d8) === CALL(0x1206) && at(0x1d61) === CALL(0x126f) &&
      (at(0x1235) === FALSE(0x1246) || at(0x1235) === FALSE(0x1242)) &&
      at(0x1ac7) === GET(0x10000) && at(0x1ac9) === 0x21000281 &&
      at(0x1b6c) === CALL(0x1ac3) && at(0x1b6d) === SET(0x10002) &&
      at(0x1bbf) === INT(0) && at(0x1bc0) === SET(0x10003) && at(0x1bc2) === GET(0x276))
    seen.add(base)
    // Shared campaign lives don't represent individual reserve teams.
    // Calling without rules restores the exact original FFA script set.
    const show = NATIVE(0xab), hide = NATIVE(0xac)
    const selected = rules && arena.map === map
    plan(base, 0x1595, [at(0x1595) === hide ? hide : show], [selected ? hide : show])
    const installed = at(0x123a) === TIMER_HOOK
    const leader = installed ? at(SCORE) - INT(0) : 0
    check(leader >= 0 && leader <= 4 && at(0x1236) === NATIVE(0x7b) &&
      at(0x123d) === ALIVE && at(0x1a19) === SET(0x279))
    plan(base, 0x1237, installed ? timed : unlimited, selected ? timed : unlimited)
    check(at(RESULT + 1) === FALSE(0x1253) && at(0x1253) === 0x43000001)
    plan(base, RESULT, [installed && at(RESULT) === SETTLE ? SETTLE : ALIVE], [ALIVE])
    plan(base, TIMER_START, installed ? clockScript(leader) : original, selected ? clockScript() : original)
    const previous = at(0x11c3) === INT(77) ? 0 : at(0x11c6) - INT(0) + 1
    check(previous >= 0 && previous <= MAX_RIVALS)
    const outer = at(0x1b6b) === GET(0xff001b) ? 0 : at(0x1b6b) - INT(0)
    const inner = at(0x1bbb) === GET(0xff001b) ? outer : at(0x1bbb) - INT(0)
    check(validPool(outer) && validPool(inner))
    const before = stageEdits(arena.minLevel, previous, at(0x127c) === RESERVE, [outer, inner])
    const after = stageEdits(arena.minLevel, arena.map === map ? rivals : 0, false, pools)
    for (let i = 0; i < before.length; i++) plan(base, before[i][0], before[i][1], after[i][1])
  }
  // Validate all stages before modifying any. No save, geometry or executable edits.
  for (const [address, value] of changes) mem.write(address, value)
  return { map, rivals, id }
}
