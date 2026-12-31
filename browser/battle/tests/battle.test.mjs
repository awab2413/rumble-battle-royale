import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectSelector, Phase } from '../index.mjs'
import { Memory } from '../memory.mjs'
import { PROTECT, SPRINT } from '../abilities.mjs'
import { fixture } from './fixture.mjs'

const allBound = { installed: true, abilities: true, gates: 4, roster: 24 }
const idle = [0, 0, 0, 0]

test('read-only selector detection follows relocated, mixed-bank rows in shared WASM memory', () => {
  const { m, views, w, dialog, multi, player, list, row, toy, join } = fixture({ shared: true })
  assert.throws(() => new Memory({ ...views, mem1: views.mem1.subarray(1) }), /MEM1/)
  assert.throws(() => new Memory({ ...views, mem2: new Uint8Array(8) }), /MEM2/)
  const inspect = () => inspectSelector(views)
  assert.deepEqual(inspect(), {
    mapID: 1, dialog, multi, players: 4, enabled: 1, list: list(0), highlight: toy(0),
    rosterReady: true, ready: true
  })
  assert.deepEqual(Array.from(views.mem1.subarray(0x4b9000, 0x4b9004)), [128, 16, 0, 0])
  join(0, false)
  join(1)
  assert.equal(inspect().enabled, 2)
  assert.equal(inspect().ready, false)
  join(0)
  w(row(0, 0) + 12, 0xdeadbeef)
  assert.equal(inspect().highlight, 0)
  assert.equal(inspect().ready, false)
  assert.equal(m.enabled(0), true)
  for (const bad of [0, 0x80000001, 0x81800000, 0x94000000, NaN, undefined, player(0) + 1]) {
    m.write(bad, 123)
    assert.equal(m.word(bad), 0)
    assert.equal(m.float(bad), 0)
    assert.equal(m.validToy(bad), false)
  }
})

test('binding validates signatures, finds moved PKCs, and safely reuses the patched selector', () => {
  const { battle, m, w, gates, code, toy, ctrl } = fixture({ shared: true })
  assert.deepEqual(battle.restore({ scripts: {} }), allBound)
  assert.equal(m.word(0x80097e8c), 0x48000000 | ((0x801b1920 - 0x80097e8c) & 0x3fffffc))
  assert.equal(m.word(0x801b1920), 0x80be0008)
  assert.equal(m.word(0x801b19a0), 0xabcddcba)
  battle.selector.setLead(3, toy(0))
  assert.equal(m.word(0x801b1998), toy(0))
  assert.equal(m.word(0x801b199c), ctrl(0))
  assert.equal(m.word(ctrl(0) + 4), 3)
  w(gates[1], 0x1d001242)
  battle.abilities.update(1, PROTECT, true)
  assert.deepEqual(battle.restore({ rematch: true }), allBound)
  assert.equal(m.word(0x801b1998), 0)
  assert.equal(m.word(0x801b199c), 0)
  assert.equal(m.word(0x801b19a0), 0xabcddcba)
  assert.equal(m.word(gates[1]), 0x1d001246)
  assert.equal(m.word(code + 4 * (0x366 + 8)), 0x4000007f)
})

test('unknown code is left intact and unsafe party sizes are unavailable', () => {
  const { battle, m, w, code, gates } = fixture()
  w(0x80097e8c, 0xdeadbeef)
  w(gates[0], 0xdeadbeef)
  w(code + 4 * 0x31b0, 0xdeadbeef)
  assert.deepEqual(battle.restore(), { installed: false, abilities: false, gates: 0, roster: 24 })
  battle.configure(0, 1)
  assert.equal(battle.choose(), false)
  assert.equal(battle.phase, Phase.Setup)
  assert.equal(battle.status().alert, 'Party data unavailable')
  battle.selector.setLead(0, 0)
  assert.equal(m.word(0x80097e8c), 0xdeadbeef)
  assert.equal(m.word(0x801b1920), 0xc0030b94)
  assert.equal(m.word(0x801b199c), 0x901b0058)
  assert.equal(m.word(gates[0]), 0xdeadbeef)
  assert.equal(m.word(code + 4 * 0x295a), 0x27000000)
})

test('setup respects guest seats and mirrors directional repeat and confirm timing', () => {
  const { battle: b } = fixture()
  b.restore()
  assert.deepEqual(b.step([8]), idle)
  assert.equal(b.lives, 3)
  for (let i = 1; i <= 19; i++) b.step([8])
  assert.equal(b.lives, 3)
  b.step([8])
  assert.equal(b.lives, 2)
  b.step([1])
  assert.equal(b.focus, 1)
  b.step([8])
  assert.equal(b.cpus, 3)
  b.setGuests(0b0101)
  assert.equal(b.cpus, 2)
  b.step([256])
  assert.equal(b.phase, Phase.Select)
  assert.equal(b.mask, 0b1010)
  assert.equal(b.status().players[1].label, 'CPU 2')
  assert.equal(b.status().players[2].label, 'P3')
  for (let i = 0; i < 9; i++) assert.deepEqual(b.step([4, 4, 4, 4]), idle)
  assert.deepEqual(b.step([4, 4, 4, 4]), [4, 0, 4, 0])
})

test('manual party lead, collision rejection, one-step undo and HUD values', () => {
  const { battle: b, menu, frames, join, select, m, toy, ctrl } = fixture()
  b.restore()
  b.configure(0, 1)
  b.setGuests(2)
  b.choose()
  join(1)
  select(1, 0)
  frames(10)
  assert.deepEqual(menu([256, 256]), idle)
  assert.deepEqual(b.picks, [[toy(0)], [], [], []])
  assert.match(b.status().alert, /already picked/)
  frames(9)
  assert.equal(b.selector.highlighted(0), toy(1))
  assert.deepEqual(menu([256]), [256, 0, 0, 0])
  assert.equal(m.word(0x801b1980), toy(0))
  assert.equal(m.word(0x801b1984), ctrl(0))
  menu()
  const p1 = b.status().players[0]
  assert.equal(p1.ready, true)
  assert.equal(p1.picks.length, 2)
  assert.deepEqual(p1.picks[0], {
    species: 1, name: 'Toy 1', moveIds: [1, 2], moves: ['First', 'Second'],
    power: 300, hp: 500, maxHp: 500
  })
  assert.deepEqual(p1.highlight, p1.picks[1])
  menu([512])
  menu([512])
  assert.equal(b.picks[0].length, 1)
  assert.equal(m.word(0x801b1980), 0)
  menu()
  menu([512])
  assert.equal(b.picks[0].length, 0)
  assert.equal(m.enabled(0), true)
  assert.deepEqual(structuredClone(b.status()), b.status())
})

test('random parties reserve distinct toys across seats and unique species per team', () => {
  const { battle: b, m, frames, menu } = fixture()
  for (let size = 1; size <= 3; size++) {
    b.restore()
    b.lives = size
    b.choose()
    frames(10)
    for (let round = 0; round < 15; round++) {
      assert.equal(menu([128, 128, 128, 128]).some(p => p & 128), false)
      frames(45)
      assert.ok(b.status().players.every(p => p.ready && !p.rolling))
      assert.equal(new Set(b.picks.flat()).size, 4 * size)
      for (const picks of b.picks) {
        assert.equal(new Set(picks.map(t => m.species(t))).size, size)
      }
    }
  }
})

test('a stale list row cannot direct the cursor or force an unconfirmed pick', () => {
  const { battle: b, m, w, row, list, toy } = fixture()
  b.restore()
  b.choose()
  w(row(0, 4) + 16, 1)
  assert.equal(b.selector.aim(0, toy(4)), 0)
  assert.equal(m.word(list(0) + 0x154), 0)
  for (let i = 0; i < 10; i++) b.step()
  b.step([256])
  assert.equal(b.slots[0].pending, toy(0))
  for (let i = 0; i < 40; i++) b.step()
  assert.equal(b.slots[0].pending, 0)
  assert.match(b.status().alert, /Choose an available toy/)
  b.step([128])
  for (let i = 0; i < 180; i++) b.step()
  assert.equal(b.picks[0].length, 0)
  assert.match(b.status().alert, /Press R to try again/)
})

test('CPU draw honors pending human picks and fills all four parties, sizes 1–3', () => {
  const { battle: b, menu, frames, m, lock, join } = fixture()
  for (let size = 1; size <= 3; size++) {
    for (let i = 0; i < 4; i++) {
      lock(i, 0)
      join(i, i === 0)
    }
    b.restore()
    b.cpus = 3
    b.lives = size
    b.choose()
    assert.equal(b.mask, 14)
    for (let i = 0; i < b.roster.length; i++) {
      b.roster.push(b.roster.shift())
      assert.equal(b.drawCpu(false), b.roster[0])
      assert.equal(b.drawCpu(true), b.roster[0])
    }
    b.slots[0].pending = b.roster[0]
    assert.equal(b.drawCpu(false), b.roster[1])
    b.slots[0].pending = 0
    menu([128])
    frames(90)
    assert.ok(b.status().players.every(p => p.ready))
    assert.deepEqual(menu([16]), idle)
    assert.equal(b.phase, Phase.Entry)
    assert.equal(b.joined, 15)
    assert.equal(new Set(b.picks.flat()).size, size * 4)
    assert.deepEqual(b.party.bench, Array(4).fill(size - 1))
    for (let i = 0; i < 4; i++) assert.equal(m.lock(i), b.picks[i][0])
  }
})

test('a mock without multiplayer data retains the fixed pulse and failure recovery', () => {
  const { battle: b, frames, menu, join, w, id, map, dialog } = fixture()
  w(dialog + 0x2c, 0)
  b.restore()
  b.choose()
  frames(10)
  menu([256])
  menu()
  menu([16])
  assert.equal(b.phase, Phase.Select)
  assert.match(b.status().alert, /Invite a friend/)
  join(1)
  menu([0, 256])
  menu()
  menu([16])
  assert.equal(b.phase, Phase.Entry)
  for (let i = 1; i <= 246; i++) {
    assert.deepEqual(b.step([15]), [i >= 24 && i < 30 ? 16 : 0, 0, 0, 0])
  }
  assert.equal(b.phase, Phase.Select)
  assert.match(b.status().alert, /Press Enter/)
  menu([16])
  w(id, 0x01040701)
  b.step()
  assert.equal(b.phase, Phase.Entry)
  w(map + 0x18, 1 << 24)
  w(id, 0x01040702)
  b.step()
  assert.equal(b.phase, Phase.Ring)
  b.step()
  assert.equal(b.started, false)
})

test('guard, sprint, recovery, held inputs and native PKC slots for each seat', () => {
  const { battle: b, m, code } = fixture()
  const read = pc => m.word(code + 4 * pc)
  for (let player = 0; player < 4; player++) {
    b.restore()
    const slot = 2 + 6 * player
    const s = b.abilities.state[player]
    const update = (buttons, active = true) => b.abilities.update(player, buttons, active)
    assert.equal(read(0x31b0), 0x1c000366)
    assert.equal(read(0x37fe), 0x1c000380)
    assert.equal(read(0x295a), 0x1c0003a0)
    assert.equal(read(0x380 + 28), 0x3fd9999a)
    assert.equal(read(0x3a0 + 39), 0x40000000 + 581)
    assert.equal(s.energy, 180)
    for (let i = 0; i < 60; i++) {
      assert.equal(update(PROTECT | SPRINT | 8 | 0x300), 8)
      assert.equal(s.shield, 60 - i)
      assert.equal(s.cooldown, 300 - i)
      assert.equal(s.sprinting, false)
      assert.equal(s.energy, 180)
      assert.equal(read(0x366 + slot), 0x40000000 + player)
      assert.equal(read(0x3a0 + slot), 0x40000000 + player)
      for (let j = 0; j < 4; j++) {
        if (j !== player) assert.equal(read(0x366 + 2 + j * 6), 0x4000007f)
      }
    }
    for (let i = 0; i < 180; i++) {
      assert.equal(update(PROTECT | SPRINT | 8), 8)
      assert.equal(s.energy, 179 - i)
      assert.equal(s.sprinting, true)
      assert.equal(read(0x380 + slot), 0x40000000 + player)
      assert.equal(read(0x366 + slot), 0x4000007f)
    }
    assert.equal(s.locked, true)
    for (let i = 0; i < 389; i++) {
      update(PROTECT | SPRINT | 8)
      assert.ok(s.locked && !s.sprinting && !s.shield)
    }
    assert.equal(s.energy, 179)
    update(PROTECT | SPRINT | 8)
    assert.ok(!s.locked && s.energy === 180 && !s.sprinting && !s.shield)
    update(SPRINT | 8)
    assert.ok(s.sprinting && s.energy === 179)
    update(PROTECT)
    assert.equal(s.shield, 60)
    for (let i = 1; i < 299; i++) update(0)
    update(PROTECT)
    assert.ok(!s.shield && s.cooldown === 1)
    update(0)
    update(PROTECT)
    assert.equal(s.shield, 60)
    assert.equal(update(0x7fff, false), 0x1fff)
    assert.ok(!s.shield && s.energy === 180)
  }
})

test('the ring masks ability keys, freezes on pause and publishes active toy stats', () => {
  const { battle: b, spawn, toy, w, map, id } = fixture()
  b.restore()
  spawn(0, toy(0))
  spawn(1, toy(1))
  w(id, 0x702)
  b.phase = Phase.Ring
  b.joined = 3
  assert.deepEqual(b.step([2048 | 1024 | 8 | 768, 1024 | 4]), [8, 4, 0, 0])
  let state = b.status()
  assert.ok(state.active && state.started)
  assert.equal(state.players[0].shield, 60)
  assert.equal(state.players[1].energy, 179)
  assert.equal(state.players[1].activeToy.name, 'Toy 2')
  assert.equal(state.players[1].hp, 501)
  assert.equal(state.players[1].left, 1)
  w(map + 0x18, 1 << 24)
  assert.deepEqual(b.step([2048 | 768, 1024]), [2048 | 768, 1024, 0, 0])
  state = b.status()
  assert.ok(!state.active && state.started)
  assert.equal(state.players[0].shield, 60)
  assert.equal(state.players[1].energy, 179)
  w(map + 0x18, 0)
  w(toy(1) + 0x6c, 0)
  b.step()
  assert.equal(b.status().players[1].energy, 180)
  assert.equal(b.status().players[1].left, 0)
})

test('simultaneous KO defers verdict, consumes reserves once and resolves a final draw', () => {
  const { battle: b, m, w, toy, ctrl, id, player, map, spawn, gates } = fixture()
  b.restore()
  b.phase = Phase.Ring
  b.joined = 3
  b.lives = 2
  w(id, 0x708)
  for (let i = 0; i < 2; i++) {
    spawn(i, toy(i))
    w(toy(i + 2) + 0x6c, 0, 99, 88)
    b.party.set(i, toy(i + 2), 0)
    b.wasBench[i] = 1
  }
  b.step()
  for (const p of gates) assert.equal(m.word(p), 0x1d001242)
  w(toy(0) + 0x6c, 0)
  w(toy(1) + 0x6c, 0)
  for (let i = 0; i < 47; i++) b.step()
  w(map + 0x18, 1 << 24)
  for (let i = 0; i < 60; i++) b.step()
  assert.equal(b.party.delay[0], 47)
  assert.equal(m.lock(0), 0)
  w(map + 0x18, 0)
  b.step()
  for (let i = 0; i < 2; i++) {
    const next = toy(i + 2)
    assert.equal(m.lock(i), next)
    assert.equal(m.word(player(i) + 0x34), ctrl(i + 2))
    assert.equal(m.word(player(i) + 4) & 2, 2)
    assert.equal(m.word(ctrl(i + 2) + 4), 4)
    assert.equal(m.word(next + 0x6c), m.word(next + 0x54))
    assert.equal(m.word(next + 0x70), 0)
    assert.equal(m.word(next + 0x74), 0)
  }
  for (let i = 0; i < 10; i++) b.step()
  assert.equal(m.word(ctrl(2) + 4), 4)
  assert.equal(b.party.bench[0], 1)
  spawn(0, toy(2))
  b.step()
  assert.equal(b.party.bench[0], 0)
  assert.equal(b.status().players[0].swapping, 95)
  for (const p of gates) assert.equal(m.word(p), 0x1d001242)
  spawn(1, toy(3))
  b.step()
  assert.equal(b.party.bench[1], 0)
  for (const p of gates) assert.equal(m.word(p), 0x1d001246)
  w(toy(2) + 0x6c, 0)
  w(toy(3) + 0x6c, 0)
  b.step()
  assert.ok(b.status().players.every(p => p.left === 0))
  for (const p of gates) assert.equal(m.word(p), 0x1d001246)
})

test('an unavailable reserve or unacknowledged switch cannot hold the arena open forever', () => {
  const { battle: b, m, w, toy, spawn, gates } = fixture()
  b.restore()
  spawn(0, toy(0))
  spawn(1, toy(1))
  const party = b.party
  party.set(0, toy(2), toy(2))
  party.set(1, toy(2), 0)
  w(toy(0) + 0x6c, 0)
  w(toy(1) + 0x6c, 0)
  for (let i = 0; i < 48; i++) party.step(true)
  assert.equal(m.lock(0), toy(2))
  assert.equal(m.lock(1), 0)
  assert.deepEqual(party.bench, [1, 0, 0, 0])
  for (let i = 0; i < 181; i++) party.step(true)
  assert.deepEqual(party.bench, idle)
  assert.deepEqual(party.sent, idle)
  for (const p of gates) assert.equal(m.word(p), 0x1d001246)
})

test('nine rematches preserve guest and CPU assignments, reset meters and ignore loading maps', () => {
  const { battle: b, w, id } = fixture()
  for (let size = 1; size <= 3; size++) {
    b.setGuests(2)
    b.cpus = 2
    b.lives = size
    b.restore()
    b.choose()
    assert.equal(b.mask, 12)
    for (let n = 1; n <= 3; n++) {
      b.phase = Phase.Ring
      b.joined = 15
      assert.equal(b.returning(), false)
      b.started = true
      for (const value of [0x01040702, 0x01040708, 0, 0x01040701]) {
        w(id, value)
        assert.equal(b.returning(), false)
      }
      w(id, 0x01040001)
      assert.equal(b.returning(), true)
      b.slots[2].pending = b.roster[0]
      b.picks[2] = [b.roster[1]]
      b.party.bench[2] = 2
      b.abilities.state[2].cooldown = 100
      b.bots.brain[2].age = 60
      assert.deepEqual(b.restore({ rematch: true }), allBound)
      assert.ok(b.phase === Phase.Select && !b.started && !b.returning() && b.roundIndex === n)
      assert.ok(b.guests === 2 && b.rejoin === 2 && b.mask === 12 && b.bots.mask === 12)
      assert.ok(b.cpus === 2 && b.lives === size)
      assert.ok(!b.slots[2].pending && !b.picks[2].length && !b.party.bench[2])
      assert.ok(!b.abilities.state[2].cooldown && !b.bots.brain[2].age)
      let joining = 0
      for (let frame = 0; frame < 40; frame++) {
        const pads = b.step()
        for (let i = 1; i < 4; i++) if (pads[i] & 256) joining |= 1 << i
      }
      assert.equal(joining, 14)
    }
    b.restore()
    assert.ok(b.phase === Phase.Setup && !b.mask && !b.rejoin && !b.roundIndex)
  }
})

test('bots wait before chasing, dash at range and disengage after a knockout', () => {
  const { battle: b, spawn, toy, w, id } = fixture()
  b.restore()
  b.cpus = 3
  b.choose()
  b.phase = Phase.Ring
  b.joined = 3
  spawn(0, toy(0), 4, 2)
  spawn(1, toy(1), -4, 2)
  w(id, 0x704)
  for (let i = 0; i < 16; i++) assert.deepEqual(b.step(), idle)
  assert.deepEqual(b.step(), [0, 4, 0, 0])
  assert.equal(b.status().players[1].sprinting, true)
  spawn(0, toy(0), -4, 1)
  assert.deepEqual(b.step(), [0, 2 | 256, 0, 0])
  assert.equal(b.status().players[1].sprinting, false)
  w(toy(0) + 0x6c, 0)
  assert.deepEqual(b.step(), idle)
  assert.equal(b.bots.brain[1].target, -1)
})

test('a large roster can roll all parties and enter battle with restore-only scans disabled', () => {
  const { battle: b, menu, frames, w, id, spawn } = fixture({ shared: true, count: 493 })
  assert.equal(b.restore().roster, 493)
  b.mem.find = () => assert.fail('A running frame attempted a full memory scan')
  b.lives = 3
  b.choose()
  frames(10)
  menu([128, 128, 128, 128])
  frames(45)
  assert.ok(b.status().players.every(p => p.ready))
  menu([16])
  assert.equal(b.phase, Phase.Entry)
  for (let i = 0; i < 4; i++) spawn(i, b.picks[i][0])
  w(id, 0x702)
  b.step()
  b.step()
  assert.ok(b.status().players.every(p => p.alive && p.left === 3))
})

test('early Enter waits on the actual CPU animation and retries only in the ready window', () => {
  const { battle: b, menu, frames, multi, w, id } = fixture({ shared: true })
  b.restore()
  b.cpus = 1
  b.choose()
  frames(10)
  menu([256])
  for (let frame = 0; frame < 90 && !b.mem.lock(3); frame++) menu()
  assert.ok(b.mem.lock(3))
  menu([16])
  assert.equal(b.phase, Phase.Entry)
  for (let frame = 0; frame < 80; frame++) assert.deepEqual(b.step([16]), idle)
  w(multi, 1)
  for (let frame = 0; frame < 38; frame++) {
    assert.deepEqual(b.step([16]), [frame % 36 < 6 ? 16 : 0, 0, 0, 0])
  }
  w(multi, 2)
  assert.deepEqual(b.step(), idle)
  w(multi, 1)
  for (let frame = 0; frame < 300; frame++) assert.deepEqual(b.step(), idle)
  assert.equal(b.phase, Phase.Entry)
  w(id, 0x702)
  assert.deepEqual(b.step(), idle)
  assert.equal(b.phase, Phase.Ring)
})

test('closing the multiplayer dialog suppresses further start pulses even when state 2 is missed', () => {
  const { battle: b, menu, frames, multi, dialog, w, join } = fixture()
  b.restore()
  b.choose()
  join(1)
  frames(10)
  menu([256, 256])
  menu()
  menu([16])
  w(multi, 1)
  assert.deepEqual(b.step(), [16, 0, 0, 0])
  w(dialog + 0x2c, 0)
  for (let frame = 0; frame < 300; frame++) assert.deepEqual(b.step(), idle)
  assert.equal(b.phase, Phase.Entry)
})

test('disconnected guest releases a locked party with native K edges and can join again', () => {
  const { battle: b, m, menu, frames, join } = fixture()
  b.restore()
  b.lives = 2
  b.setGuests(2)
  b.choose()
  join(1)
  frames(10)
  menu([128, 128])
  frames(40)
  assert.ok(b.status().players[1].ready)
  b.setGuests(0)
  assert.equal(menu([0, 128])[1], 512)
  assert.equal(m.lock(1), 0)
  assert.equal(m.word(0x801b1988), 0)
  assert.equal(b.picks[1].length, 0)
  assert.equal(b.status().players[1].enabled, false)
  assert.equal(b.status().players[1].ready, false)
  b.setGuests(2)
  menu([16, 256])
  assert.equal(b.phase, Phase.Select)
  assert.match(b.status().alert, /leave/)
  frames(35)
  assert.equal(m.enabled(1), false)
  assert.equal(b.status().players[1].rolling, false)
  assert.equal(b.status().players[0].ready, true)
  assert.equal(menu([0, 256])[1], 256)
  assert.equal(m.enabled(1), true)
  assert.equal(b.picks[1].length, 0)
})

test('a canceled selection or mid-roll disconnect clears all guest reservations', () => {
  const { battle: b, m, menu, frames, join } = fixture()
  b.restore()
  b.lives = 3
  b.setGuests(6)
  b.choose()
  join(1)
  join(2)
  frames(10)
  menu([0, 256, 128])
  frames(6)
  assert.equal(b.picks[1].length, 1)
  assert.equal(b.picks[2].length, 3)
  b.setGuests(2)
  menu([0, 512, 128])
  assert.equal(b.picks[1].length, 0)
  assert.equal(b.picks[2].length, 0)
  assert.equal(b.slots[2].rolling, 0)
  assert.equal(m.enabled(2), false)
  menu()
  menu([0, 512])
  menu()
  assert.equal(m.enabled(1), false)
  assert.equal(b.slots[1].joined, false)
})

test('a guest leaving after Enter but before acceptance sends selection back to the host', () => {
  const { battle: b, menu, frames, join } = fixture()
  b.restore()
  b.setGuests(2)
  b.choose()
  join(1)
  frames(10)
  menu([256, 256])
  menu()
  menu([16])
  assert.equal(b.phase, Phase.Entry)
  b.setGuests(0)
  assert.deepEqual(menu(), [0, 512, 0, 0])
  assert.equal(b.phase, Phase.Select)
  assert.equal(b.joined, 0)
  frames(40)
  assert.equal(b.mem.enabled(1), false)
  menu([16])
  assert.match(b.status().alert, /Invite/)
})

test('a guest disconnect after native acceptance cannot cancel a match already loading', () => {
  const { battle: b, menu, frames, join, w, multi, id } = fixture()
  b.restore()
  b.setGuests(2)
  b.choose()
  join(1)
  frames(10)
  menu([256, 256])
  menu()
  menu([16])
  w(multi, 1)
  assert.deepEqual(b.step(), [16, 0, 0, 0])
  w(multi, 2)
  b.setGuests(0)
  assert.deepEqual(b.step(), idle)
  assert.equal(b.phase, Phase.Entry)
  assert.equal(b.joined, 3)
  w(id, 0x708)
  assert.deepEqual(b.step(), idle)
  assert.equal(b.phase, Phase.Ring)
  assert.equal(b.joined, 3)
})

test('a knockout on the final tick takes precedence over the previously sampled HP leader', () => {
  for (const [hp1, hp2, winner, timed] of [[0, 240, 2, false], [0, 0, 0, false], [1, 240, 1, true]]) {
    const { battle: b, spawn, toy, w, map, id, scripts } = fixture()
    b.restore()
    spawn(0, toy(0))
    spawn(1, toy(1))
    w(id, 0x10702)
    b.phase = Phase.Ring
    b.joined = 3
    b.guests = 2
    b.draft = { map: 2, guests: 2 }
    const at = pc => scripts.battle_02 + 32 + pc * 4
    w(at(0x123a), 0x1c001a23)
    w(at(0x1a31), 0x40000000, 0x0a010003)
    w(toy(0) + 0x6c, 400)
    w(toy(1) + 0x6c, 240)
    w(map + 0x24, 1, -1)
    b.step()
    assert.equal(b.mem.word(at(0x1a31)), 0x40000001)
    w(toy(0) + 0x6c, hp1)
    w(toy(1) + 0x6c, hp2)
    w(map + 0x18, 1 << 24)
    w(map + 0x24, 0, 0)
    for (let i = 0; i < 45; i++) b.step()
    assert.deepEqual(b.status().result, { winner, rivals: 0, timed })
    assert.equal(b.status().clock.winner, winner)
  }
})

test('a delayed recoil defeat draws only when the winning team has no spare toy', () => {
  for (const spare of [0, 1]) {
    const { battle: b, spawn, toy, w, map, id } = fixture()
    b.restore()
    spawn(0, toy(0))
    spawn(1, toy(1))
    w(id, 0x10702)
    b.phase = Phase.Ring
    b.joined = 3
    b.guests = 2
    b.draft = { map: 2, guests: 2 }
    b.clock = { step() {}, status() { return null }, frames: 3100, expired: false }
    if (spare) b.party.set(0, toy(2), 0)
    b.step()
    w(map + 0x18, 1 << 24)
    w(map + 0x28, 0)
    w(toy(0) + 0x6c, 1)
    w(toy(1) + 0x6c, 0)
    for (let i = 0; i < 23; i++) b.step()
    assert.equal(b.status().result, null)
    w(toy(0) + 0x6c, 0)
    for (let i = 23; i < 45; i++) b.step()
    assert.deepEqual(b.status().result, { winner: spare ? 1 : 0, rivals: 0, timed: false })
    assert.equal(b.status().players[0].left, spare)
  }
})

test('custom results wait for the native result box and require a fresh host action', () => {
  const { battle: b, spawn, toy, w, map, id } = fixture()
  b.restore()
  spawn(0, toy(0))
  spawn(1, toy(1))
  w(id, 0x10702)
  b.phase = Phase.Ring
  b.joined = 3
  b.guests = 2
  b.accepted = true
  b.draft = { map: 2, guests: 2 }
  b.clock = { step() {}, status() { return null }, frames: 3520, expired: false }
  // Neither player can open the solo campaign's pause menu during PvP.
  assert.deepEqual(b.step([16 | 4, 16 | 2]), [4, 2, 0, 0])
  w(map + 0x18, 1 << 24)
  w(map + 0x28, -1)
  w(toy(0) + 0x6c, 0)
  b.step([256, 256])
  assert.equal(b.result, null)
  w(map + 0x28, 0)
  for (let i = 0; i < 44; i++) assert.deepEqual(b.step([256, 256]), idle)
  assert.equal(b.status().result, null)
  assert.deepEqual(b.step([256, 256]), idle)
  assert.deepEqual(b.status().result, { winner: 2, rivals: 0, timed: false })
  b.acceptFrames = 7
  for (let i = 0; i < 7; i++) assert.deepEqual(b.step([0, 256]), [256, 0, 0, 0])
  assert.deepEqual(b.step([256, 256]), idle)
  b.restore()
  assert.equal(b.status().result, null)
})
