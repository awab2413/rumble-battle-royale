import assert from 'node:assert/strict'
import test from 'node:test'
import { GUARD_BYTES, GUARD_STORAGE } from '../../bootstrap/slot.mjs'
import { PROTECT, SPRINT } from '../abilities.mjs'
import { activeMove, guardMeter } from '../protect.mjs'
import { fixture } from './fixture.mjs'

const move2 = 256, move1 = 512, right = 4
const base = 0x80a8a278, firstTexture = 0x80a8a280
const effects = 0x91957200, textures = 0x91a9b7a0, kabe = textures + 0x5700
const shell = effects + 0x129284, flash = effects + 0x55a34, star = effects + 0x114248
const vars = i => 0x81401000 + 0x1000 * i

function ring(shared = false, bind = true) {
  const scene = fixture({ shared })
  const { m, w, actor, spawn, toy, code, battle } = scene
  const at = pc => m.word(code + pc * 4)
  const pkc = (pc, ...words) => w(code + pc * 4, ...words)
  pkc(0x31c4, 0x1d0035b9, 0x1900005c)
  pkc(0x295e, 0x27000000, 0x1b0001de, 0x1b0001ca, 0x0a000045)
  pkc(0x3ce, 0x280000f0)
  pkc(0x3de, 0x42000009)
  w(0x80119660, 2, 24)
  w(GUARD_STORAGE, base)
  w(base - 4, 42)
  w(base + GUARD_BYTES, 43)
  w(effects, 0x52454646)
  w(textures, 0x52454654)
  w(kabe + 4, 0x400040)
  w(kabe + 28, kabe + 64)
  for (const [p, name] of [[shell, 0xb516], [flash, 0x235e], [star, 0xa6f2]]) {
    w(p, effects + name, 0x14c)
    w(p + 0x154, p === flash ? 0xa8 : 0x9c)
  }
  w(shell + 0x1c0, kabe)
  for (let i = 0; i < 4; i++) {
    spawn(i, toy(i))
    w(actor(i) + 0x114, vars(i) - 0x100)
    w(vars(i) - 0x100 + 0x24, 0x7d, vars(i))
  }
  battle.teamMode = true
  if (bind) assert.ok(battle.restore().abilities)
  const tick = (mask = 0, seat = 0, alive = true) => battle.abilities.update(seat, mask, alive)
  // Follow the branch the Wii would execute on a valid hit. Feed that
  // branch's immediate back to the script variables for the next sample.
  function hit(i = 0) {
    const pc = at(0x366 + 5 + i * 6) & 0xffffff
    assert.equal(at(0x366 + 2 + i * 6), 0x40000000 | i)
    assert.equal(at(pc + 4), 0x0a000045)
    w(vars(i) + 0x22c, at(pc + 3) & 0xffff)
    return at(pc + 6) & 0xffff
  }
  return { ...scene, at, pkc, tick, hit, state: battle.abilities?.state }
}

test('the title allocation and all three guard emitters are checked before installation', () => {
  const { at, pkc, m, w, battle } = ring(true, false)
  for (const bad of [0, 0x80119460, base + 1, 0x817ffffc, shell]) {
    w(GUARD_STORAGE, bad)
    assert.throws(() => battle.restore(), /effect data/)
  }
  w(GUARD_STORAGE, base)
  w(flash + 4, 0)
  assert.throws(() => battle.restore(), /effect data/)
  w(flash + 4, 0x14c)
  pkc(0x31c5, 0)
  assert.throws(() => battle.restore(), /guard script/)
  assert.equal(m.word(shell + 0x1c0), kabe)
  assert.equal(at(0x295a), 0x27000000)
  assert.equal(m.word(firstTexture + 4), 0)
  pkc(0x31c5, 0x1900005c)
  assert.ok(battle.restore().abilities)
  assert.ok(battle.restore().abilities)
  assert.equal(at(0x31b0), 0x27000000)
  assert.equal(at(0x31c5), 0x1c000366)
  assert.equal(m.word(shell + 0x1c0), firstTexture)
  for (const [fx, size, life] of [[shell, 128, 24], [flash, 80, 10], [star, 96, 14]]) {
    const tex = m.word(fx + 0x1c0)
    assert.equal(tex % 32, 0)
    assert.equal(m.word(tex + 8), size * size * 4)
    assert.equal(m.word(tex + 28), tex + 64)
    assert.equal(m.word(fx + 0x10), 0x10000 | life)
    assert.equal(m.word(m.word(fx + 0x1f8)), 0xac180301)
    assert.equal(m.word(m.word(fx + 0x1fc)), 0xac030001)
    const tracks = m.word(fx + 0x1f4) >>> 16
    assert.equal(tracks, fx === shell ? 3 : 2)
    const last = fx + 0x1f8 + (tracks - 1) * 4
    assert.ok(m.word(last) + m.word(last + 4 * tracks) <= base + GUARD_BYTES)
  }
  const track = m.word(shell + 0x200)
  assert.equal(m.word(track), 0xac680401)
  const count = m.word(track + 32) >>> 16
  assert.equal(count, 9)
  const table = track + 36 + count * 16
  for (let i = 0; i < count; i++) {
    const ptr = m.word(table + 4 + 4 * i)
    assert.equal(ptr, firstTexture + i * (64 + 128 * 128 * 4))
    assert.equal(m.word(track + 48 + 16 * i), i)
    assert.ok(m.word(track + 36 + 16 * i) >>> 16 < 24)
  }
  assert.equal(m.word(base - 4), 42)
  assert.equal(m.word(base + GUARD_BYTES), 43)
  assert.equal(m.word(kabe + 28), kabe + 64)
})

test('all four seats cover 24 updates, then an empty guard is punishable for 12', () => {
  const { state, tick, at } = ring(true)
  const buttons = PROTECT | right | SPRINT | move1 | move2
  for (let i = 0; i < 4; i++) {
    const s = state[i]
    for (let t = 0; t < 36; t++) {
      assert.equal(tick(buttons, i), right)
      assert.equal(s.sprinting, false)
      assert.equal(s.energy, 180)
      assert.equal(s.shield, Math.max(0, 24 - t))
      assert.equal(s.cooldown, 180 - t)
      assert.equal(guardMeter(s).title, t < 24 ? 'Protect!' : 'Open!')
      assert.equal(at(0x366 + 2 + i * 6), 0x40000000 | (t < 24 ? i : 127))
      assert.equal(at(0x3a0 + 2 + i * 6), at(0x366 + 2 + i * 6))
    }
    assert.equal(tick(buttons, i), right | move1 | move2)
    assert.ok(s.sprinting)
    for (let t = 37; t < 195; t++) tick(PROTECT, i)
    assert.deepEqual(guardMeter(s), { title: 'Guard', fraction: 1, gold: false, open: false })
  }
})

test('first contact at either edge of both windows produces one result per seat', () => {
  const { state, tick, hit, w } = ring()
  for (const [i, when] of [1, 9, 10, 24].entries()) {
    const perfect = when <= 9
    const s = state[i]
    tick(PROTECT, i)
    for (let t = 1; t < when; t++) tick(0, i)
    assert.equal(hit(i), perfect ? 602 : 89)
    tick(0, i)
    assert.equal(guardMeter(s).title, perfect ? 'Perfect!' : 'Block!')
    assert.equal(s.cycle, perfect ? 120 : 180)
    assert.equal(s.cooldown, s.cycle - when)
    w(vars(i) + 0x22c, perfect ? 0x7101 : 0x7102)
    for (let t = when + 1; t < 24; t++) assert.equal(tick(perfect ? 0 : move2, i), 0)
    assert.equal(guardMeter(s).gold, perfect)
    if (when !== 24) tick(0, i)
    assert.equal(s.shield, 0)
    assert.equal(s.lag, perfect ? 0 : 4)
    assert.ok(Math.abs(guardMeter(s).fraction - 24 / s.cycle) < 1e-8)
    if (!perfect) for (let t = 1; t < 4; t++) assert.equal(tick(move2, i), 0)
    assert.equal(tick(move2, i), move2)
  }
})

test('gold needs a fresh action and disables both protection hooks on that very update', () => {
  const { state, tick, hit, at } = ring()
  tick(PROTECT | move2)
  hit()
  assert.equal(tick(move2), 0)
  assert.equal(state[0].shield, 23)
  assert.equal(tick(move1), move1)
  assert.equal(at(0x366 + 2), 0x4000007f)
  assert.equal(at(0x3a0 + 2), 0x4000007f)
  for (let n = 3; n < 120; n++) tick()
  assert.equal(state[0].cooldown, 1)
  tick(PROTECT)
  assert.equal(state[0].shield, 24)
  assert.equal(guardMeter(state[0]).title, 'Protect!')
  tick(PROTECT, 1)
  hit(1)
  assert.equal(tick(move1, 1), 0) // P2 has no second move
  assert.ok(state[1].shield)
  tick(SPRINT, 1)
  assert.ok(state[1].shield)
  tick(0, 1)
  tick(SPRINT | right, 1)
  assert.equal(state[1].shield, 0)
  assert.ok(state[1].sprinting)
  tick(PROTECT, 2)
  hit(2)
  state[2].locked = true
  state[2].energy = 0
  tick(SPRINT | right, 2)
  assert.ok(state[2].shield)
  assert.equal(state[2].sprinting, false)
})

test('a guard cannot cover an attack, carry a held press to a reserve or queue indefinitely', () => {
  const { m, state, w, tick } = ring()
  const s = state[0]
  tick(move2)
  tick(PROTECT)
  assert.equal(s.shield, 0)
  w(vars(0) + 0x28c, 116)
  for (const depth of [0x7d, 0x7e, 0xf0]) {
    w(vars(0) - 0x100 + 0x24, depth)
    assert.equal(activeMove(m, 0), 116)
  }
  for (let n = 0; n < 12; n++) tick(PROTECT)
  w(vars(0) - 0x100 + 0x24, 0x7d)
  w(vars(0) + 0x28c, 0)
  tick(PROTECT)
  assert.equal(s.shield, 0)
  tick()
  w(vars(0) + 0x28c, 116)
  tick(PROTECT)
  for (let n = 0; n < 4; n++) tick()
  w(vars(0) + 0x28c, 0)
  tick()
  assert.equal(s.shield, 24)
  tick(PROTECT, 0, false)
  tick(PROTECT)
  assert.equal(s.shield + s.cooldown + s.lag + s.cue, 0)
  tick()
  s.cooldown = 6
  tick(PROTECT)
  for (let n = 0; n < 5; n++) tick()
  assert.equal(s.shield, 24)
})

test('draft CPUs react to a visible move after a delay and must spend the same guard to counter', () => {
  const { battle, state, w, id, join, spawn, toy, hit, tick } = ring()
  w(id, 0x702)
  join(2, false)
  join(3, false)
  spawn(0, toy(0), 1.25)
  const bots = battle.bots
  bots.mask = 2
  bots.useDraftMoves([{ id: 1, power: 40, rangeType: 0, rangeLength: 1.5, cycleFrames: 20 }])
  bots.brain[1].random = () => 0
  function decide() {
    const out = [move2, 0, 0, 0]
    bots.step(false, out, state)
    tick(out[1], 1)
    return out[1]
  }
  // Held P1 attack buttons alone cannot cause a response.
  for (let n = 0; n < 28; n++) assert.equal(decide() & PROTECT, 0)
  w(vars(0) - 0x100 + 0x24, 0xf0)
  w(vars(0) + 0x28c, 116)
  for (let n = 0; n < 11; n++) assert.equal(decide() & PROTECT, 0)
  assert.equal(decide(), PROTECT)
  assert.equal(hit(1), 602)
  assert.equal(decide() & move2, 0)
  for (let n = 0; n < 10; n++) assert.equal(decide() & move2, 0)
  assert.equal(decide() & move2, move2)
  assert.equal(state[1].shield, 0)
  assert.equal(state[1].cycle, 120)
  assert.equal(state[1].cooldown, 108)
  w(vars(0) + 0x28c, 0)
  decide()
  w(vars(0) + 0x28c, 116)
  for (let n = 0; n < 20; n++) assert.equal(decide() & PROTECT, 0)
})
