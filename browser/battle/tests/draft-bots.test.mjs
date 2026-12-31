import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { catalog } from '../../catalog/index.mjs'
import { readContent } from '../../game/content.mjs'
import { GUARD_FRAMES, PROTECT, SPRINT } from '../abilities.mjs'
import { Bots } from '../bots.mjs'
import { fixture } from './fixture.mjs'

const first = 256, second = 512, right = 4
const moves = [
  { id: 80, power: 40, rangeType: 0, rangeLength: 1.5, cycleFrames: 20 },
  { id: 81, power: 50, rangeType: 7, rangeLength: 5, cycleFrames: 80 },
  { id: 82, power: 0, rangeType: 5, rangeLength: 6, cycleFrames: 25 },
  { id: 83, power: 30, rangeType: 8, rangeLength: 0.8, cycleFrames: 35 },
]

// Player 1 stands to the right of CPU 2. Only the controller output may
// change. The synthetic positions, HP, and move IDs are all held in Wii RAM.
function arena(records = moves) {
  const { m, w, id, spawn, toy } = fixture()
  w(id, 0x702)
  const target = d => spawn(0, toy(0), d)
  const equip = (a, b = 0, slot = 1) => {
    w(toy(slot) + 0x18, a, b)
    spawn(1, toy(slot))
  }
  target(4)
  equip(80, 81)
  const out = [12, 0, 0, 0]
  const readOnly = Object.create(m)
  readOnly.write = () => assert.fail('CPU wrote to game memory')
  readOnly.find = () => assert.fail('CPU scanned memory during a frame')
  let bots
  const step = () => {
    bots.step(false, out)
    assert.equal(out[0], 12)
    return out[1]
  }
  const begin = () => {
    bots = new Bots(readOnly, 2)
    if (records) bots.useDraftMoves(records)
    for (let i = 0; i < 16; i++) assert.equal(step(), 0)
    return step()
  }
  return { equip, target, step, begin, w, toy }
}

test('only draft CPUs take an available shot before closing to melee range', () => {
  assert.equal(arena(null).begin(), right)
  assert.equal(arena([]).begin(), right)
  const { begin, step, target } = arena()
  target(7)
  assert.equal(begin(), right | SPRINT)
  target(4)
  assert.equal(step(), right | second)
})

test('a reserve drops stale inputs and picks the close attack in either slot', () => {
  const { begin, step, target, equip } = arena()
  assert.equal(begin(), right | second)
  equip(83, 82, 2)
  assert.equal(step(), right)
  target(1.4)
  assert.equal(step(), right | first)
  equip(81, 80, 3)
  assert.equal(step(), right | second)
  equip(80, 81, 4)
  assert.equal(step(), right | first)
  equip(81, 0, 5)
  target(4)
  assert.equal(step(), right | first)
})

test('long attacks get one tap, time for the move to finish, and room to fire again', () => {
  const { begin, step } = arena()
  assert.equal(begin(), right | second)
  for (let i = 1; i <= 8; i++) assert.equal(step(), right | second)
  for (let i = 9; i < 80; i++) assert.equal(step() & (right | first | second), 0)
  assert.equal(step(), right | second)
})

test('guard cancels the held button and does not consume an attack while shielded', () => {
  const { begin, step, w, toy } = arena(moves.map(m => ({ ...m, cycleFrames: 20 })))
  assert.equal(begin(), right | second)
  let guard = false
  for (let i = 0; i < 8 && !guard; i++) {
    w(toy(1) + 0x6c, 490 - i)
    guard = step() === PROTECT
  }
  assert.ok(guard)
  for (let i = 1; i < GUARD_FRAMES; i++) assert.equal(step() & (first | second), 0)
  assert.equal(step() & (first | second), second)
  w(toy(1) + 0x6c, 0)
  assert.equal(step(), 0)
})

const { RUMBLE_WPSE_APP: app, RUMBLE_WPSE_DOL: dol } = process.env
test('US default attacks can engage up close and actual projectiles can fire at distance', {
  skip: !(app && dol) && 'requires RUMBLE_WPSE_APP and RUMBLE_WPSE_DOL',
}, () => {
  const bytes = readFileSync(app)
  const book = catalog(readContent(bytes), bytes, readFileSync(dol))
  const { equip, target, begin } = arena(book.moves)
  const byId = new Map(book.moves.map(move => [move.id, move]))
  const shot = id => {
    const move = byId.get(id)
    return move?.power && move.rangeLength >= 4 && [5, 7, 10, 11, 15].includes(move.rangeType)
  }
  let shotCount = 0
  for (const fighter of book.fighters) {
    const { first: a, second: b } = fighter
    equip(a, b)
    for (const d of [1, 3]) {
      target(d)
      const button = begin() & (first | second)
      const selected = button === first ? a : button === second ? b : 0
      if (d === 1) assert.ok(byId.get(selected)?.power, fighter.name)
      else if (shot(a) || shot(b)) {
        assert.ok(shot(selected), fighter.name)
        shotCount++
      } else assert.equal(button, 0, fighter.name)
    }
  }
  assert.equal(shotCount, 39)
})
