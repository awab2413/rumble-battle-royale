import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fixture } from '../../battle/tests/fixture.mjs'
import { balancedStats, LEVEL, POWER, setRoster } from '../roster.mjs'

const cells = 0x92a00000
const mon = 0x8035df88, forms = 0x80361cc8
const stat = (row, col) => cells + (row + 1) * 160 + col * 8 + 4
const entries = Array.from({ length: 12 }, (_, i) => ({
  species: 3, form: 0, first: 55, second: i % 2 ? 0 : 56,
}))
const valid = toy => toy.first === 55 && [0, 56].includes(toy.second)

function selector(shared = true) {
  const state = fixture({ shared })
  const { m, w, spawn, toy } = state
  w(0x80119660, 2, 24)
  w(m.session() + 0xc4, cells, 509 * 20)
  w(m.session() + 0xe8, 508, 20)
  w(forms + 4, 3)
  w(mon + 3 * 28, 3 << 23, 0, 254 << 16, mon, mon)
  w(stat(3, 0), 130)
  w(stat(3, 1), 70)
  w(stat(3, 14), 80)
  w(stat(3, 16), 55)
  for (const t of m.roster()) {
    w(t + 0x20, LEVEL)
    w(t + 0x38, 0x52420000 | m.species(t))
    w(t + 0x48, 0x12345678)
  }
  spawn(0, toy(1))
  state.battle.restore()
  return state
}

// Compare fields with an independent forward evaluation of the game's
// level-40 initialization script, including its two seed rolls.
function verify(m, t, row) {
  const level = m.word(t + 0x20), rnd = m.word(t + 0x38)
  const [a, d, h, speed] = [0, 1, 14, 16].map(col => m.word(stat(row, col)))
  const range = Math.floor(level ** 1.4)
  const ap = Math.floor(Math.sqrt(a) * level ** 2 * 0.5 + 5) + rnd % (range * 2 + 1) - range
  const dp = Math.floor(d * level / 16 + 5) + rnd % 7 - 3
  const hp = Math.ceil(Math.floor(h ** 0.66 * level / 3) * (level + 20) / 80 + 20)
  const power = Math.floor(Math.floor((Math.sqrt(ap) * 12 + dp + hp * 0.9) / 3.9) ** 1.1)
  assert.equal(level, 40)
  assert.equal(power, 700)
  const trainer = m.word(t + 0x48)
  assert.equal(rnd % 45, 22, 'Hidden Power is independent of player and slot')
  assert.ok(((trainer ^ (trainer >>> 16) ^ rnd ^ (rnd >>> 16)) & 0xffff) >= 8)
  assert.deepEqual(Array.from({ length: 10 }, (_, i) => m.word(t + 0x54 + i * 4)),
    [hp, ap, dp, speed, power, level, hp, 0, 0, power])
}

test('four matching teams keep distinct native objects, moves, full HP and controller references', () => {
  const { m, toy, player, ctrl, battle } = selector()
  const before = m.roster()
  const addresses = setRoster(m, entries, valid)
  assert.equal(new Set(addresses).size, 12)
  assert.deepEqual(m.roster(), before)
  assert.ok(!addresses.includes(toy(0))) // highlighted
  assert.ok(!addresses.includes(toy(1))) // current lead
  assert.equal(m.word(player(0) + 0x28), toy(1))
  assert.equal(new Set(addresses.map(t => m.word(t + 0x38))).size, 12)
  addresses.forEach((t, i) => {
    assert.ok(m.validToy(t))
    assert.equal(m.word(t + 4), ctrl(i + 2))
    assert.equal(m.word(ctrl(i + 2) + 4), 3)
    assert.equal(m.species(t), 3)
    assert.equal(m.word(t + 0x14), 1)
    assert.equal(m.word(t + 0x18), 55)
    assert.equal(m.word(t + 0x1c), entries[i].second)
    assert.equal(m.power(t), POWER)
    verify(m, t, 3)
  })
  assert.equal(battle.selector.aim(0, addresses[0]), 1)
  assert.throws(() => setRoster(m, entries, valid), /fresh roster/)
})

test('the same Survival rival has identical stats with and without a player mirror', () => {
  const { m, w } = selector()
  for (const col of [0, 1, 14, 16]) w(stat(25, col), m.word(stat(3, col)))
  const read = id => [0, 1, 14, 16].map(col => m.word(stat(id, col)))
  const original = read(25)
  setRoster(m, entries, valid, [{ species: 3 }, { species: 25 }, { species: 25 }])
  assert.notDeepEqual(read(25), original)
  assert.deepEqual(read(3), read(25))
})

test('forcing a regular color keeps all stat and move rolls even for a matching trainer', () => {
  const first = selector()
  const addresses = setRoster(first.m, entries, valid)
  const { m, w } = selector()
  for (const t of addresses) w(t + 0x48, first.m.word(t + 0x38))
  const rerolled = setRoster(m, entries, valid)
  for (const t of rerolled) {
    assert.notEqual(m.word(t + 0x38), first.m.word(t + 0x38))
    verify(m, t, 3)
  }
  assert.equal(new Set(rerolled.map(t => m.word(t + 0x38))).size, 12)
})

test('one-move fighters and empty bench slots retain seat order on ordinary buffers', () => {
  const { m } = selector(false)
  const group = entries.map((e, i) => i % 3 ? null : { species: e.species, first: e.first })
  const addresses = setRoster(m, group, valid)
  assert.equal(addresses.length, 12)
  addresses.forEach((t, i) => {
    if (i % 3) assert.equal(t, 0)
    else {
      assert.ok(m.validToy(t))
      assert.equal(m.word(t + 0x1c), 0)
      verify(m, t, 3)
    }
  })
})

test('missing data, unknown forms, invalid last picks and active picks fail before any write', () => {
  const { m, lock, toy, w } = selector()
  const write = m.write.bind(m)
  let writes = 0
  m.write = (...args) => { writes++; write(...args) }
  const fail = (items, error) => {
    writes = 0
    assert.throws(() => setRoster(m, items, valid), error)
    assert.equal(writes, 0)
  }
  fail(entries.slice(0, 11), /four parties/)
  fail(entries.map(() => null), /Choose a fighter/)
  fail([...entries.slice(1), { ...entries[0], form: 7 }], /species or form/)
  fail([...entries.slice(1), { ...entries[0], first: 59 }], /Invalid fighter/)
  fail([...entries.slice(1), { ...entries[0], second: 55 }], /Invalid fighter/)
  lock(0, toy(2))
  fail(entries, /already chose/)
  lock(0, 0)
  w(m.session() + 0xc4, 0)
  fail(entries, /Species table/)
})

test('equal Power retains faster, offensive and defensive builds', () => {
  const fast = balancedStats(180, 45, 35, 70)
  const tank = balancedStats(50, 190, 140, 50)
  assert.equal(fast.power, tank.power)
  assert.ok(fast.spd > tank.spd && fast.ap > tank.ap)
  assert.ok(tank.hp > fast.hp && tank.dp > fast.dp)
  assert.throws(() => balancedStats(0, 40, 40, 50))
})

const app = process.env.RUMBLE_WPSE_APP
const dol = process.env.RUMBLE_WPSE_DOL
test('all locally available US models and default moves reproduce Power 700 after initialization',
  { skip: !(app && dol) && 'requires RUMBLE_WPSE_APP and RUMBLE_WPSE_DOL' }, async () => {
    const { catalog, isLegal } = await import('../../catalog/index.mjs')
    const { speciesRows } = await import('../../catalog/tables.mjs')
    const { executable } = await import('../../catalog/resources.mjs')
    const { readContent } = await import('../../game/content.mjs')
    const bytes = readFileSync(app), image = readFileSync(dol)
    const content = readContent(bytes)
    const book = catalog(content, bytes, image)
    const properties = speciesRows(content.files.get('PiiPropData.pkc'), 0x28000211)
    const rom = executable(image)
    const base = { 413: 498, 487: 500, 492: 501, 479: 502 }
    const { m, w } = selector()
    for (const [address, size] of [[mon, 560 * 28], [forms, 508 * 2]]) {
      const original = rom.table(address, size)
      for (let i = 0; i < size; i += 4) w(address + i, original.getUint32(i))
    }
    const originals = m.roster().map(t => [t, m.word(t + 0x10), m.word(t + 0x38)])
    let tested = 0
    for (let i = 0; i < book.fighters.length; i += 12) {
      for (const [t, data, seed] of originals) { w(t + 0x10, data); w(t + 0x38, seed) }
      const group = Array.from({ length: 12 }, (_, j) => book.fighters[i + j] ?? null)
      const rows = group.map(fighter => {
        if (!fighter) return 0
        const { species, form } = fighter
        const row = form && base[species] ? base[species] + form : species
        const props = properties(species, form)
        for (const col of [0, 1, 14, 16]) w(stat(row, col), props[col])
        return row
      })
      const addresses = setRoster(m, group, entry => isLegal(book, entry))
      addresses.forEach((t, j) => {
        if (!group[j]) return assert.equal(t, 0)
        const { species, form, sex, first, second } = group[j]
        assert.equal(m.word(m.word(t + 0x10)) >>> 18, species * 32 + form)
        assert.equal(m.word(t + 0x14), sex)
        assert.equal(m.word(t + 0x18), first)
        assert.equal(m.word(t + 0x1c), second)
        verify(m, t, rows[j])
        tested++
      })
    }
    assert.equal(tested, 271)
  })
