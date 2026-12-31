import assert from 'node:assert/strict'
import test from 'node:test'
import { isLegal } from '../index.mjs'
import { executable, speciesData } from '../resources.mjs'
import { learnset, moveRows, speciesRows } from '../tables.mjs'

const int = n => 0x40000000 | (n & 0xffffff)
function script(...words) {
  const bytes = Buffer.alloc(32 + words.length * 4)
  bytes.writeUInt32BE(0x706b1a20, 0)
  bytes.writeUInt32BE(words.length * 4, 8)
  words.forEach((word, i) => bytes.writeUInt32BE(word, 32 + i * 4))
  return bytes
}

test('common properties apply to alternate forms unless explicitly overridden', () => {
  const common = [int(2), 0x280001ff, 1, int(30), int(20), 0x28000212, 3, 0x1f000000]
  const variant = [int(2), int(1), 0x280001ff, 2, int(7), 0x41000000, 0x3fc00000, 0x03000000,
    0x28000211, 3, 0x1f000000]
  const read = speciesRows(script(...common, ...variant), 0x28000211)
  assert.deepEqual(read(2, 0), [30, 20])
  assert.deepEqual(read(2, 1), [7, -1.5])
  assert.deepEqual(read(2, 2), [30, 20])
  assert.equal(read(3, 0), undefined)
  assert.throws(() => speciesRows(script(...common, ...common), 0x28000211), /duplicate/)
  assert.throws(() => speciesRows(script(...common.slice(0, -1)), 0x28000211), /table call/)
})

test('move records use player power and timing, preserving the native range geometry', () => {
  const row = new Array(44).fill(int(0))
  row[0] = int(1)
  row[1] = int(0x80001)
  row[3] = int(1)
  row[5] = int(7)
  row[6] = [0x41000000, 0x40600000]
  row[10] = int(4)
  row[11] = int(0x90000)
  row[12] = int(35)
  row[13] = int(65)
  row[22] = int(8)
  row[23] = int(60)
  row[24] = int(15)
  row[25] = int(10)
  row[26] = int(100)
  row[27] = int(2)
  const read = () => moveRows(script(0x1f000000, ...row.flat(), 0x28000280, 44, 0x1f000000),
    ['', 'Dash'], ['A', 'B'], ['Move forward.'])
  assert.deepEqual(read().get(1), {
    id: 1, name: 'Dash', type: 'B', stars: 4, power: 35, description: 'Move forward.',
    rangeType: 7, rangeLength: 3.5, cycleFrames: 35,
  })
  row[6] = int(-2)
  assert.equal(read().get(1).rangeLength, -2)
  row[6] = [0x41000000, 0x7fc00000]
  assert.throws(read, /range or timing/)
  row[6] = int(3)
  row[10] = int(6)
  assert.throws(read, /move record/)
  row[10] = int(2)
  row[11] = int(0x90001)
  assert.throws(read, /identifiers/)
})

test('level pairs, extra groups and duplicate moves yield distinct assignable IDs', () => {
  const records = new Set([2, 54, 77, 103, 118])
  const rows = learnset([-2, 103, -6, 1, 54, 30, 77, -5, 54, -1, 118], records)
  assert.deepEqual(rows.ids, [54, 77, 103, 118])
  assert.deepEqual(rows.leveled, [{ level: 1, id: 54 }, { level: 30, id: 77 }])
  for (const bad of [[54], [-7, 54], [-6, 120, 54], [-6, 1], [-2, 500], [-2, 2]]) {
    assert.throws(() => learnset(bad, records), /Unexpected/)
  }
})

test('the validator rejects arbitrary moves, duplicates and unknown species or forms', () => {
  const fighters = [{ species: 4, form: 0, moves: [90, 70] }, { species: 4, form: 1, moves: [88] }]
  const valid = toy => isLegal({ fighters }, toy)
  const toy = { species: 4, form: 0, first: 90, second: 70 }
  assert.equal(valid(toy), true)
  assert.equal(valid({ species: 4, first: 70 }), true)
  assert.equal(valid({ species: 4, form: 1, first: 88, second: 0 }), true)
  for (const edit of [
    { species: 0 }, { species: 5 }, { form: 1 }, { form: -1 }, { first: 0 },
    { first: 88 }, { first: '90' }, { second: 90 }, { second: -1 }, { second: 7.5 },
  ]) assert.equal(valid({ ...toy, ...edit }), false)
  assert.equal(valid(null), false)
})

test('DOL addresses resolve through section headers and unpack the selected form and sex', () => {
  const address = 0x8035df88, start = 256
  const dol = Buffer.alloc(0x5000)
  dol.writeUInt32BE(start, 0)
  dol.writeUInt32BE(address, 72)
  dol.writeUInt32BE(dol.length - start, 144)
  dol.writeUInt16BE(4, start + 0x80361cc8 - address + 6)
  const p = start + 5 * 28
  dol.writeUInt16BE(3 << 7 | 1 << 2, p)
  dol.writeUInt8(10 << 4, p + 2)
  dol.writeUInt8(2 << 5, p + 3)
  dol.writeUInt16BE(115 << 6, p + 4)
  dol.writeUInt8(80 << 1, p + 6)
  dol.writeUInt8(5 << 3, p + 7)
  dol.writeUInt8(9 << 3, p + 8)
  dol.writeUInt8(254, p + 9)
  dol.writeUInt32BE(address + 0x4400, p + 16)
  dol.write('female', start + 0x4400)
  const read = speciesData(executable(dol))
  assert.deepEqual(read(3, 1), {
    sex: 1, model: 'female.brres', size: 2, scale: 1.15, primary: 5, secondary: 9,
    boneType: 10, motionRate: 0.8,
  })
  assert.throws(() => read(3, 2), /species record/)
  for (const [species, form] of [[NaN, 1], [3, '1'], [0, 0], [3, -1], [3, 32], [999, 1]]) {
    assert.throws(() => read(species, form), /species or form/)
  }
  dol.writeUInt32BE(0, p + 16)
  assert.throws(() => read(3, 1), /address/)
  assert.throws(() => executable(dol.subarray(0, -1)), /section/)
})
