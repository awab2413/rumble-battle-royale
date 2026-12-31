import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Memory } from '../../battle/memory.mjs'
import { Party } from '../../battle/party.mjs'
import { archive, patchScripts, readContent } from '../../game/content.mjs'
import { ARENAS, ArenaClock, configureArena, destination, readRivals, RECOIL_FRAMES, rivalPools, setLastReserveGate } from '../index.mjs'

// Build the current open-source scripts, without a game, emulator or save.
const edits = JSON.parse(execFileSync('python3', ['-B', '-c', [
  'import json, patch_stage, patch_select',
  "print(json.dumps([list(patch_stage.changes()), list(patch_select.changes('battle_01'))]))",
].join('\n')], { cwd: fileURLToPath(new URL('../../../src/', import.meta.url)) }))

const word = (base, pc) => base + 32 + pc * 4
function fixture() {
  const data = new Map()
  const mem = {
    word: p => data.get(p) || 0,
    write: (p, n) => data.set(p, n),
    arena: () => false,
  }
  const scripts = { CEnemyPii: 0x90090000, CPlayerPii: 0x900a0000 }
  mem.write(scripts.CPlayerPii, 0x706b1a20)
  mem.write(scripts.CPlayerPii + 8, 61272)
  for (const [pc, factor] of [[0x3311, 0x3e851eb8], [0x3344, 0x3e8f5c29], [0x3352, 0x3e99999a], [0x3360, 0x3ea3d70a]]) {
    const code = [0x1b00005f, 0x1d000000 + pc + 4, 0x19010007, 0x41000000, factor, 0x07000000, 0x0a010007]
    code.forEach((v, i) => mem.write(word(scripts.CPlayerPii, pc + i - 4), v))
  }
  mem.write(scripts.CEnemyPii, 0x706b1a20)
  mem.write(scripts.CEnemyPii + 8, 76744)
  mem.write(word(scripts.CEnemyPii, 0x3c45), 0x1b00005f)
  mem.write(word(scripts.CEnemyPii, 0x3c46), 0x1d003c59)
  mem.write(word(scripts.CEnemyPii, 0x3c47), 0x1b0000b5)
  mem.write(word(scripts.CEnemyPii, 0x3c68), 0x19010001)
  mem.write(word(scripts.CEnemyPii, 0x3c6b), 0x1d003ce7)
  mem.write(word(scripts.CEnemyPii, 0x3c88), 0x40000066)
  mem.write(word(scripts.CEnemyPii, 0x3ce7), 0x41000000)
  mem.write(word(scripts.CEnemyPii, 0x2642), 0x1a000d7f)
  const put = (pc, code) => code.forEach((n, i) => mem.write(word(scripts.CEnemyPii, pc + i), n))
  put(0xc79, [0x4c04fffd, 0xfff7fffd, 0xffebfff1, 0x1b00005f, 0x1d000c83])
  for (const [pc, value] of [[0xc66, 0x40000000], [0xc6c, 0x3fe66666], [0xc72, 0x3fc00000], [0xc80, 0x40000000]]) {
    put(pc - 2, [0x19010004, 0x41000000, value, 0x07000000, 0x0a010004])
  }
  for (const i of [1, 2, 4, 6, 8]) {
    const base = scripts['battle_0' + i] = 0x90000000 + i * 0x10000
    mem.write(base, 0x706b1a20)
    mem.write(base + 8, i === 1 ? 29760 : 30124)
    for (const [pc, code] of edits[Number(i === 1)]) {
      code.forEach((op, j) => mem.write(word(base, pc + j), op))
    }
    mem.write(word(base, 0x1a19), 0x0a000279)
    for (let j = 0; j < 48; j++) mem.write(word(base, 0x1a22 + j), 0x12340000 + j)
    mem.write(word(base, 0x1a22), 0x40000100)
    mem.write(word(base, 0x1a23), 0x1b0001aa)
    mem.write(word(base, 0x1a29), 0x1b00007b)
    if (i === 1) continue
    // Only the extra version guards, in otherwise empty memory.
    for (const [pc, op] of [
      [0x1284, 0x2e000000], [0x1285, 0x1900020f],
      [0x1286, 0x1f000000], [0x1287, 0x40000000], [0x1288, 0x1e000000],
      [0x1595, 0x1b0000ab],
      [0x1b33, 0x40000001], [0x1b34, 0x1b00026d],
      [0x1b36, 0x40000002], [0x1b37, 0x1b00026d],
      [0x1ac7, 0x19010000], [0x1ac9, 0x21000281],
      [0x1b6b, 0x19ff001b], [0x1b6c, 0x1a001ac3], [0x1b6d, 0x0a010002],
      [0x1bbb, 0x19ff001b], [0x1bbc, 0x40000000], [0x1bbd, 0x0b000000], [0x1bbe, 0x1d001c07],
      [0x1bbf, 0x40000000], [0x1bc0, 0x0a010003], [0x1bc2, 0x19000276],
    ]) mem.write(word(base, pc), op)
  }
  return { data, mem, scripts }
}

test('rank destinations, reversible edits and reserve gates across rematches', () => {
  const { data, mem, scripts } = fixture()
  const initial = new Map(data)
  const party = new Party(mem, scripts)
  assert.equal(party.gates.length, 4)
  assert.deepEqual(ARENAS.map(a => destination(a.map)), [0x10702, 0x40702, 0x30702, 0x20702])
  for (const { map, id } of ARENAS) {
    for (const rivals of [0, 8, 12, 19]) {
      party.gate(true)
      assert.deepEqual(configureArena(mem, scripts, { map, rivals }), { map, rivals, id })
      assert.ok(party.gates.every(p => mem.word(p) === 0x1d001242))
      configureArena(mem, scripts, { map, rivals })
      party.gate(false)
      assert.ok(party.gates.every(p => mem.word(p) === 0x1d001246))
      const lobby = word(scripts.battle_01, 0x1b40)
      assert.equal(mem.word(lobby), map === 2 ? initial.get(lobby) : (0x40000000 | id))
      assert.equal(mem.word(word(scripts.CEnemyPii, 0x3c45)), rivals ? 0x40000000 : 0x1b00005f)
      assert.equal(mem.word(word(scripts.CEnemyPii, 0x3c68)), rivals ? 0x1c003ce7 : 0x19010001)
      for (const pc of [0x3311, 0x3344, 0x3352, 0x3360]) {
        assert.equal(mem.word(word(scripts.CPlayerPii, pc)), 0x3e8f5c29)
      }
      setLastReserveGate(mem, scripts, map, true)
      for (const a of ARENAS) {
        const start = word(scripts['battle_0' + a.map], 0x11c3)
        assert.equal(mem.word(start), rivals && map === a.map ? 0x1c001273 : initial.get(start))
        const lives = word(scripts['battle_0' + a.map], 0x1595)
        assert.equal(mem.word(lives), map === a.map ? 0x1b0000ac : initial.get(lives))
      }
    }
  }
  configureArena(mem, scripts)
  assert.deepEqual(data, initial)
})

test('reject invalid rules, live swaps or a changed script before any write', () => {
  const { data, mem, scripts } = fixture()
  const initial = new Map(data)
  for (const rules of [{ map: 3 }, { map: '2' }, { rivals: -1 }, { rivals: 20 }, { rivals: 0.5 }]) {
    assert.throws(() => configureArena(mem, scripts, rules), RangeError)
  }
  const choose = () => configureArena(mem, scripts, { map: 4, rivals: 12 })
  mem.arena = () => true
  assert.throws(choose, /before entering/)
  assert.deepEqual(data, initial)
  mem.arena = () => false
  mem.write(word(scripts.battle_08, 0x1b37), 1)
  const corrupt = new Map(data)
  assert.throws(choose, /Unexpected US/)
  assert.deepEqual(data, corrupt)
})

test('two uniform draws reach each distinct ordered source pair exactly once', () => {
  const pairs = new Set()
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 5; j++) {
      const samples = [(i + 0.5) / 6, (j + 0.5) / 5]
      const pair = rivalPools(() => samples.shift())
      assert.equal(samples.length, 0)
      assert.equal(pair[0], i)
      assert.notEqual(pair[0], pair[1])
      assert.ok(pair[1] >= 0 && pair[1] < 6)
      pairs.add(pair.join(','))
    }
  }
  assert.equal(pairs.size, 30)
  assert.deepEqual(rivalPools(() => 0), [0, 1])
  assert.deepEqual(rivalPools(() => 1 - Number.EPSILON), [5, 4])
  for (const bad of [1, -1, NaN]) assert.throws(() => rivalPools(() => bad), RangeError)
})

// Check the picker input and the branch between the two spawn loops.
// Both calls must store the returned pool size into the same local.
function checkPools(mem, base, [outer, inner]) {
  const at = pc => mem.word(word(base, pc))
  const source = pc => at(pc) === 0x19ff001b ? 0 : at(pc) - 0x40000000
  assert.equal(source(0x1b6b), outer)
  assert.equal(at(0x1b6c), 0x1a001ac3)
  assert.equal(at(0x1b6d), 0x0a010002)
  if (outer === inner) {
    assert.equal(at(0x1bbb), 0x19ff001b)
    assert.equal(at(0x1bbe), 0x1d001c07)
  } else {
    assert.equal(at(0x1bbb), 0x40000000 + inner)
    assert.equal(at(0x1bbc), at(0x1b6c))
    assert.equal(at(0x1bbd), at(0x1b6d))
    assert.equal(at(0x1bbe), 0x1c001bbf)
  }
}

test('native source overrides are reversible and confined to the selected rival stage', () => {
  const { mem, scripts, data } = fixture()
  const baseline = new Map(data)
  for (const pools of [[], [0], [1, 2, 3], [6, 1], [0, -1], [0, 0.5], [2, '3'], null, Array(2)]) {
    assert.throws(() => configureArena(mem, scripts, { map: 2, rivals: 8, pools }), RangeError)
  }
  assert.deepEqual(data, baseline)
  for (const map of [2, 4, 6, 8]) {
    for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) {
      const pools = [a, b]
      configureArena(mem, scripts, { map, rivals: 19, pools })
      for (const { map: candidate } of ARENAS) {
        checkPools(mem, scripts['battle_0' + candidate], candidate === map ? pools : [0, 0])
      }
    }
    configureArena(mem, scripts, { map, rivals: 12 })
    checkPools(mem, scripts['battle_0' + map], [0, 0])
    configureArena(mem, scripts, { map, rivals: 0, pools: [1, 5] })
    checkPools(mem, scripts['battle_0' + map], [0, 0])
  }
  configureArena(mem, scripts)
  assert.deepEqual(data, baseline)
  mem.write(word(scripts.battle_02, 0x1bbc), 9)
  const corrupt = new Map(data)
  assert.throws(() => configureArena(mem, scripts, { map: 2, rivals: 19, pools: [1, 2] }), /Unexpected US/)
  assert.deepEqual(data, corrupt)
})

test('native HP multipliers follow the original player-count table during rival rounds only', () => {
  const { mem, scripts, data } = fixture()
  const at = pc => mem.word(word(scripts.CEnemyPii, pc))
  const scalar = pc => new Float32Array(new Uint32Array([at(pc)]).buffer)[0]
  function bonuses() {
    const result = []
    for (let i = 0; i < 4; i++) {
      const entry = at(0xc7a + (i >> 1))
      const offset = i & 1 ? entry >> 16 : entry << 16 >> 16
      const operand = 0xc79 + offset + 2
      result.push(i ? scalar(operand) : 1)
    }
    return [scalar(0xc80), ...result]
  }
  const stock = [2, 1, 1.5, 1.8, 2].map(Math.fround)
  assert.deepEqual(bonuses(), stock)
  for (const [map, level, hp] of [[2, 36, 1.5], [8, 37, 1.65], [6, 38, 1.8], [4, 39, 2], [2, 36, 1.5]]) {
    configureArena(mem, scripts, { map, rivals: 8 })
    assert.deepEqual(bonuses(), [hp, 1, 1.1, 1.2, 1.3].map(Math.fround))
    assert.equal(mem.word(word(scripts['battle_0' + map], 0x1b33)), 0x40000000 + level)
    assert.equal(mem.word(word(scripts['battle_0' + map], 0x1b36)), 0x40000000 + 40)
  }
  configureArena(mem, scripts, { map: 4, rivals: 0 })
  assert.deepEqual(bonuses(), stock)
  mem.write(word(scripts.CEnemyPii, 0xc6c), 0)
  const corrupt = new Map(data)
  assert.throws(() => configureArena(mem, scripts, { map: 6, rivals: 12 }), /Unexpected US/)
  assert.deepEqual(data, corrupt)
})

test('read only live native rivals, respect the BWorld fighter list and tolerate teardown', () => {
  const { mem } = fixture()
  const map = 0x90000010, world = 0x90001000, entries = 0x90010000
  const actor = 0x90020000, ppd = 0x90030000
  Object.assign(mem, {
    arena: () => true,
    valid: p => p >= 0x90000000 && p < 0x94000000 && !(p & 3),
    map: () => map,
    float: p => mem.word(p),
    species: p => mem.word(p + 16),
    power: p => mem.word(p + 0x64),
  })
  mem.write(map + 0x40, world)
  mem.write(world + 0x58, entries)
  mem.write(world + 0x64, entries)
  const add = (i, type, next, hp) => {
    const node = entries + 16 * i, a = actor + i * 0x200, p = ppd + i * 0x100
    mem.write(node, type)
    mem.write(node + 4, next << 16)
    mem.write(node + 8, a)
    mem.write(a, 0x803a16d0)
    mem.write(a + 0x14, 1)
    mem.write(a + 0x30, 3)
    mem.write(a + 0x38, 2)
    mem.write(a + 0xfc, p)
    mem.write(p + 0x10, 12)
    mem.write(p + 0x54, 100)
    mem.write(p + 0x64, 500)
    mem.write(p + 0x6c, hp)
  }
  add(0, 128, 4, 99) // player
  add(3, 256, 2, 50)
  add(1, 256, 3, 0) // pending destruction
  add(2, 16, 5, 10) // end of the fighter prefix
  add(4, 256, 0, 100)
  const expected = [{ ppd: ppd + 0x300, hp: 50, maxHp: 100, x: 3, z: 2, species: 12, power: 500 }]
  assert.deepEqual(readRivals(mem), expected)
  mem.write(entries + 16 + 4, 4 << 16) // stale cycle
  assert.deepEqual(readRivals(mem), expected)
  mem.write(world + 0x64, entries + 1)
  assert.deepEqual(readRivals(mem), [])
  mem.write(world + 0x64, entries)
  mem.arena = () => false
  assert.deepEqual(readRivals(mem), [])
})

// Run only the start, tick and intro branches generated here and in
// src/patch_stage.py. Stub the native object and UI calls at the boundary.
function run({ mem, scripts }, pc, players, enemies = 0, seconds = 5, overtime = false, recoil = Infinity) {
  const stack = []
  let paused = false, elapsed = 0
  const vars = { 0x236: players.length, 0x279: Number(overtime), 0xff001b: pc === 0x1206 ? 77 : 0 }
  const result = {}
  function pop() {
    assert.ok(stack.length, 'operand stack underflow')
    return stack.pop()
  }
  const natives = {
    0x6f: () => { paused = true },
    0x71: () => 0,
    0x79: () => { result.time = pop(); result.overtime = !!vars[0x279] },
    0x7a: () => { assert.equal(stack.length, 0) },
    0x7b: () => seconds,
    0x7e: () => 0,
    0xb4: () => { result.count = pop() },
    0x16a: () => Number(!!pop()),
    0x17e: () => { pop(); pop() },
    0x180: () => { pop(); pop(); pop() },
    0x1aa: () => { assert.equal(pop(), 256); return enemies },
    0x220: () => { const i = pop(); return players.includes(i) ? i + 1 : 0 },
    0x221: () => Number(players.includes(pop())),
    0x227: () => pop() && elapsed < recoil ? 100 : 0,
    0x288: () => { assert.ok(paused); elapsed++ },
  }
  for (let budget = 400 + RECOIL_FRAMES * 8; budget--; ) {
    if (pc === 0x124e || pc === 0x1253) {
      assert.equal(stack.length, 0)
      assert.ok(paused)
      assert.ok(!elapsed || elapsed === RECOIL_FRAMES)
      return { winner: pc === 0x124e ? vars[0x10003] : 0 }
    }
    const instr = mem.word(word(scripts.battle_04, pc++))
    const op = instr >>> 24, arg = instr & 0xffffff
    if (op === 0x20 || op === 0x01) continue
    if (op === 0x40) stack.push(arg)
    else if (op === 0x19) stack.push(vars[arg] ?? 0)
    else if (op === 0x0a) vars[arg] = pop()
    else if (op === 0x1c) pc = arg
    else if (op === 0x1d) { if (!pop()) pc = arg }
    else if (op === 0x24) { if (pop()) pc = arg }
    else if (op === 0x1f) pop()
    else if (op === 0x05) stack.push(pop() + pop())
    else if (op === 0x06) { const rhs = pop(); stack.push(pop() - rhs) }
    else if (op === 0x0b) stack.push(Number(pop() === pop()))
    else if (op === 0x0d) stack.push(Number(pop() < pop()))
    else if (op === 0x0e) stack.push(Number(pop() > pop()))
    else if (op === 0x1a) {
      assert.equal(arg, 0x1b31, 'must call the first wave only')
      assert.equal(vars[0xff001b], 0)
      assert.ok(vars[0x276] <= 11 && vars[0x277] <= 8)
      result.wave = vars[0x276] + vars[0x277]
      vars[0xff001b]++
      stack.push(0)
    } else if (op === 0x1b) {
      assert.ok(natives[arg], 'unexpected native ' + arg.toString(16))
      stack.push(natives[arg]() ?? 0)
    } else if (op === 0x1e) {
      assert.deepEqual(stack, [0])
      if (result.wave) assert.equal(vars[0xff001b], 77)
      return result
    } else assert.fail('unexpected instruction at ' + (pc - 1).toString(16))
  }
  assert.fail('branch failed to return')
}

test('one native wave, no campaign preview and no premature player win', () => {
  const f = fixture()
  const party = new Party(f.mem, f.scripts)
  for (const rivals of [1, 8, 12, 19]) {
    configureArena(f.mem, f.scripts, { map: 4, rivals })
    for (const players of [[0], [0, 2], [0, 1, 2, 3]]) {
      assert.deepEqual(run(f, 0x126f, players), {})
      const count = players.length + rivals - 1
      assert.deepEqual(run(f, 0x11bd, players), { wave: rivals, count })
      assert.deepEqual(run(f, 0x1206, players, rivals), { count })
    }
    assert.deepEqual(run(f, 0x1206, [1, 3], 0), { count: 1 })
    assert.deepEqual(run(f, 0x1206, [3], 0), { winner: 4 })
    assert.deepEqual(run(f, 0x1206, [], rivals), { winner: 0 })
    party.gate(true)
    assert.deepEqual(run(f, 0x1206, [], rivals), {})
    assert.deepEqual(run(f, 0x1206, [0], 0), {})
    party.gate(false)
    setLastReserveGate(f.mem, f.scripts, 4, true)
    assert.deepEqual(run(f, 0x1206, [], rivals), {})
    assert.deepEqual(run(f, 0x1206, [0], rivals), { count: rivals })
    assert.deepEqual(run(f, 0x1206, [0], 0), { winner: 1 })
    setLastReserveGate(f.mem, f.scripts, 4, false)
    assert.deepEqual(run(f, 0x1206, [], rivals), { winner: 0 })
  }
})

function timedMatch(rivals = 0, custom = true) {
  const f = fixture(), { mem, scripts } = f
  if (custom) configureArena(mem, scripts, { map: 4, rivals })
  const map = 0x900c0000
  const ids = [0, 1]
  const party = { sent: [0, 0, 0, 0], bench: [0, 0, 0, 0] }
  Object.assign(mem, {
    arena: () => true, map: () => map, playing: () => true,
    player: i => map + 0x1000 + i * 0x100,
    valid: p => p >= 0x90000000 && p < 0x94000000 && !(p & 3),
    enabled: i => ids.includes(i),
  })
  const hp = (i, h, total) => {
    const toy = map + 0x2000 + i * 0x100
    const actor = map + 0x3000 + i * 0x200
    mem.write(mem.player(i) + 0x28, toy)
    mem.write(mem.player(i) + 0x60, actor)
    mem.write(actor + 0x14, i + 1)
    mem.write(actor + 0xfc, toy)
    mem.write(toy + 0x6c, h)
    mem.write(toy + 0x54, total)
  }
  hp(0, 100, 200)
  hp(1, 45, 100)
  mem.write(map + 12, map + 256)
  mem.write(map + 256, destination(4))
  const clock = new ArenaClock(mem, scripts, 4)
  const tick = (frames, step = -1) => {
    mem.write(map + 0x24, frames)
    mem.write(map + 0x28, step)
    clock.step(party)
    return clock.status()
  }
  return { f, clock, ids, hp, party, tick }
}

test('delayed recoil can draw the last-life exchange but cannot overturn a reserve or a timeout', () => {
  for (const rivals of [0, 19]) {
    const { f, party, tick } = timedMatch(rivals)
    tick(1800)
    assert.deepEqual(run(f, 0x1206, [3], 0, 30, false, 23), { winner: 0 })
    assert.deepEqual(run(f, 0x1206, [3], 0, 30, false), { winner: 4 })
    tick(1)
    assert.deepEqual(run(f, 0x1206, [0, 1], 0, 0, true, 23), { winner: 1 })
    assert.deepEqual(run(f, 0x1206, [0], 0, 0, true, 23), { winner: 0 })
    party.bench[0] = 1
    tick(1)
    assert.deepEqual(run(f, 0x1206, [0], 0, 30, false, 23), { winner: 1 })
  }
})

test('one 50-second extension, finite deadline and natural KO precedence on ordinary and rival maps', () => {
  for (const rivals of [0, 8, 12, 19]) {
    const { f, ids, tick } = timedMatch(rivals)
    const count = 1 + rivals
    assert.equal(tick(0, 0), null)
    assert.deepEqual(tick(3600), { seconds: 60, overtime: false, expired: false, winner: 0 })
    assert.deepEqual(run(f, 0x1206, ids, rivals, 1 / 60), { count })
    tick(1)
    assert.deepEqual(run(f, 0x1206, ids, rivals, 0), { count, time: 50, overtime: true })
    assert.deepEqual(tick(3000), { seconds: 50, overtime: true, expired: false, winner: 0 })
    assert.deepEqual(run(f, 0x1206, ids, rivals, 1 / 60, true), { count })
    tick(1)
    assert.deepEqual(run(f, 0x1206, ids, rivals, 0, true), { winner: rivals ? 0 : 1 })
    assert.deepEqual(run(f, 0x1206, [1], 0, 0, true), { winner: 2 })
    assert.deepEqual(run(f, 0x1206, [], rivals, 0, true), { winner: 0 })
    if (rivals) {
      assert.deepEqual(run(f, 0x1206, [0], rivals, -1, true), { winner: 0 })
    } else {
      assert.deepEqual(tick(0, 0), { seconds: 0, overtime: true, expired: true, winner: 1 })
    }
  }
})

test('the stopped clock agrees with the native result for last-tick KOs and genuine timeouts', () => {
  for (const [p1, p2, enemy, timed, winner] of [
    [0, 45, false, false, 2], // previous leader was knocked out
    [0, 0, false, false, 0],  // simultaneous KO
    [0, 0, true, false, 0],   // entire party lost while rivals remain
    [0, 45, true, true, 0],   // one player still has rivals to defeat
    [20, 45, true, true, 0],  // surviving rivals prevent a player victory
    [20, 45, false, true, 1], // damage after the last score sample
  ]) {
    const { f, ids, hp, tick } = timedMatch(enemy ? 8 : 0)
    const { mem } = f
    if (enemy) {
      // Even a rival with zero HP still counts during its KO animation.
      const world = 0x900d0000, entries = 0x900d1000
      mem.write(mem.map() + 0x40, world)
      mem.write(world + 0x58, entries)
      mem.write(world + 0x64, entries)
      mem.write(entries, 256)
      mem.write(entries + 8, 0x900d2000)
      assert.deepEqual(readRivals(mem), [])
    }
    tick(1)
    tick(3000)
    tick(1)
    hp(0, p1, 200)
    hp(1, p2, 100)
    const live = ids.filter(i => [p1, p2][i])
    const native = run(f, 0x1206, live, Number(enemy), 0, true)
    assert.equal(native.winner, winner)
    const result = tick(0, 0)
    assert.equal(result.winner, native.winner)
    assert.equal(result.expired, timed)
    hp(1, 0, 100)
    assert.deepEqual(tick(0, 0), result, 'the frozen result cannot be changed by actor teardown')
  }
})

test('timeout ranks remaining lives then HP proportion, handles swaps and treats exact ties as a draw', () => {
  const { f, ids, hp, party, tick } = timedMatch()
  function check(expected) {
    tick(5)
    assert.deepEqual(run(f, 0x1206, ids, 0, 0, true), { winner: expected })
  }
  check(1)
  party.bench[1] = 1
  check(2)
  party.bench[0] = 1
  check(1)
  hp(1, 50, 100)
  check(0)
  hp(1, 0, 100)
  check(1)
  party.sent[1] = 1
  hp(1, 100, 100)
  check(1)
  ids.push(2, 3)
  party.bench[3] = 2
  hp(3, 1, 160)
  check(4)
  f.mem.arena = () => false
  configureArena(f.mem, f.scripts)
  assert.equal(f.mem.word(word(f.scripts.battle_04, 0x1a31)), f.mem.word(word(f.scripts.battle_01, 0x1a31)))
})

test('clock is inert in classic play, during a pause, on another map and in the menu', () => {
  for (const mode of ['classic', 'pause', 'other', 'menu']) {
    const { f: { data, mem }, party, clock } = timedMatch(0, mode !== 'classic')
    mem.write(mem.map() + 0x24, 60)
    mem.write(mem.map() + 0x28, -1)
    if (mode === 'pause') mem.playing = () => false
    if (mode === 'other') mem.write(mem.map() + 256, destination(2))
    if (mode === 'menu') mem.arena = () => false
    const saved = new Map(data)
    clock.step(party)
    assert.equal(clock.status(), null)
    assert.deepEqual(data, saved)
  }
})

// Match the optional local parity check in ../../game/tests/scripts.test.mjs.
// Read an already extracted WPSE01 app only when explicitly supplied. All
// edits apply to an in-memory copy and must revert byte for byte.
const app = process.env.RUMBLE_WPSE_APP
test('all four US arenas restore the FFA archive exactly', { skip: !app && 'requires RUMBLE_WPSE_APP' }, () => {
  const bytes = readFileSync(app)
  const content = readContent(bytes), files = archive(bytes)
  const oracle = fileURLToPath(new URL('../../game/tests/native.py', import.meta.url))
  const changes = JSON.parse(execFileSync('python3', ['-B', oracle]))
  const mem2 = new Uint8Array(new SharedArrayBuffer(0x4000000))
  const mem = new Memory({ mem1: new Uint8Array(0x1800000), mem2 })
  const live = mem2.subarray(0x1b27d80, 0x1b27d80 + content.scripts.length)
  live.set(content.scripts)
  const targets = patchScripts(mem2, content, { ...changes, CEnemyPii: [] })
  const baseline = Buffer.from(live)
  const party = new Party(mem, targets)
  assert.equal(party.gates.length, 4)
  for (const { map, id, rivalHP } of ARENAS) {
    assert.ok(files.has('stage/battle/0' + map + '.arc.cx'))
    for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) {
      const pools = [a, b]
      configureArena(mem, targets, { map, rivals: 19, pools })
      checkPools(mem, targets['battle_0' + map], pools)
    }
    for (const rivals of [0, 1, 8, 12, 19, 0]) {
      const rules = { map, rivals }
      assert.deepEqual(configureArena(mem, targets, rules), { ...rules, id })
      assert.equal(mem.float(word(targets.CEnemyPii, 0xc80)), rivals ? Math.fround(rivalHP) : 2)
      party.gate(true)
      setLastReserveGate(mem, targets, map, true)
      configureArena(mem, targets, rules)
      party.gate(false)
    }
  }
  configureArena(mem, targets)
  assert.equal(Buffer.compare(baseline, live), 0)
})
