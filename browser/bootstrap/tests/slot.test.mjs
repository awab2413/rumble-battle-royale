// Exercise the classic-worker installer entirely with synthetic data.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { freshToys, installFreshSlot, GUARD_BYTES, GUARD_STORAGE } from '../slot.mjs'
import { readContent } from '../../game/content.mjs'

function moveTable(limit = 448, count = 16) {
  const words = []
  for (let species = 1; species <= limit; species++) {
    words.push(0x40000000 + species, 0x280001ff, 1, 0x40fffffa)
    for (let i = 0; i < count; i++) {
      words.push(0x40000001 + i, 0x40000000 + species + i)
    }
    words.push(0x28000215, 2 + 2 * count, 0x1f000000)
  }
  const data = Buffer.alloc(32 + words.length * 4)
  data.writeUInt32BE(0x706b1a20, 0)
  data.writeUInt32BE(words.length * 4, 8)
  words.forEach((word, i) => data.writeUInt32BE(word, 32 + i * 4))
  return data
}

const entry = 0x80119460
const waits = [0x801185d8, 0x801187d8]
const table = moveTable()

function image() {
  const start = 0x80118000
  const base = 0x1000
  const offset = address => base + address - 0x80000000
  const dol = Buffer.alloc(0x2100)
  dol.writeUInt32BE(0x100, 0)
  dol.writeUInt32BE(start, 72)
  dol.writeUInt32BE(0x2000, 144)
  dol.writeUInt32BE(0x9421ff40, 0x100 + entry - start)
  for (const address of waits) dol.writeUInt32BE(0x2c1e04b0, 0x100 + address - start)
  const heap = Buffer.from(new SharedArrayBuffer(0x120008), 8)
  heap.set(dol.subarray(0x100), offset(start))
  return { heap, dol, offset, install: (moves = table, teams = false) => installFreshSlot(heap, base, dol, moves, teams) }
}

test('chooses 24 unique species and two moves from each species’ level-up row', () => {
  const toys = freshToys(table)
  assert.equal(toys.length, 24)
  assert.equal(new Set(toys.map(t => t.species)).size, 24)
  for (const { species, first, second } of toys) {
    assert.ok(first >= species && first < species + 16)
    assert.ok(second >= species && second < species + 16)
    assert.notEqual(first, second)
  }
})

test('rejects incomplete tables and missing or too-short move rows before writing', () => {
  const { heap, install } = image()
  const before = Buffer.from(heap)
  for (const data of [null, table.subarray(1), table.subarray(0, -4), moveTable(447), moveTable(448, 2)]) {
    assert.throws(() => install(data), /move table/)
    assert.deepEqual(heap, before)
  }
})

const app = process.env.RUMBLE_WPSE_APP
test('the US archive resolves every fighter and both moves', { skip: !app && 'requires RUMBLE_WPSE_APP' }, () => {
  const { names, moves, files } = readContent(readFileSync(app))
  const toys = freshToys(files.get('WazaTableData.pkc'))
  assert.equal(toys.length, 24)
  for (const { species, first, second } of toys) {
    assert.ok(names[species]?.trim())
    assert.ok(moves[first]?.trim())
    assert.ok(moves[second]?.trim())
    assert.notEqual(first, second)
  }
})

test('checks both reminder waits and the full patch span before changing any word', () => {
  for (const address of [...waits, entry, entry + 0x20f + 24 * 12]) {
    const { heap, install, offset } = image()
    heap[offset(address)] ^= 1
    const before = Buffer.from(heap)
    assert.throws(() => install(), /title session/)
    assert.deepEqual(heap, before)
  }
})

test('installs a big-endian entry and preserves the packed species, move and level fields', () => {
  const { heap, install, offset } = image()
  const readSlot = install()
  const read = address => heap.readUInt32BE(offset(address))
  assert.equal(read(entry), 0x9421ff80)
  for (const address of waits) assert.equal(read(address), 0x2c1e0001)
  assert.deepEqual({ ...readSlot() }, { stage: 0, count: 0, slot: 0, data: 0 })
  freshToys(table).forEach(({ species, first, second }, i) => {
    const p = entry + 0x210 + i * 12
    assert.equal(read(p) >>> 23, species)
    assert.equal(read(p) >>> 16 & 127, 0)
    assert.equal(read(p) & 0xffff, first)
    assert.equal(read(p + 4) >>> 16, second)
    assert.equal(read(p + 4) & 0xffff, 40)
    assert.ok(read(p + 8))
  })
  assert.throws(() => install(), /title session/)
})

test('only the full menu reserves effect storage, checks its span and restores the roster vector', () => {
  const { heap, install, offset } = image()
  heap[offset(GUARD_STORAGE) + 3] = 1
  assert.throws(() => install(table, true), /title session/)
  heap[offset(GUARD_STORAGE) + 3] = 0
  install(table, true)
  const read = address => heap.readUInt32BE(offset(address))
  assert.equal(GUARD_STORAGE, entry + 0x210 + 24 * 12)
  assert.equal(read(GUARD_STORAGE), 0)
  const code = Array.from({ length: 128 }, (_, i) => read(entry + 4 * i))
  const pc = code.indexOf(0x3c60000a)
  assert.ok(pc >= 0)
  assert.equal(GUARD_BYTES, 0xa0000)
  assert.equal(entry + (pc + 1) * 4 + ((code[pc + 1] & ~3) << 6 >> 6), 0x801b1450)
  assert.deepEqual(code.slice(pc + 2, pc + 5), [0x907f0130, 0x7fc3f378, 0x38800018])
})

test('native calls target the expected game methods and leave the original session driver in control', () => {
  const { heap, install, offset } = image()
  install()
  const calls = []
  for (let address = entry; address < entry + 0x200; address += 4) {
    const ins = heap.readUInt32BE(offset(address))
    if (ins === 0x4e800020) {
      assert.deepEqual(calls, [
        0x8019e890, 0x80124a20, 0x80124a50, 0x8006ec10, 0x80167e60, 0x80167e10,
        0x80160cc0, 0x800b4000, 0x800b3180, 0x800b4310,
        0x80165c00, 0x80165c00, 0x80165c00, 0x80165c00, 0x80165c00,
      ])
      return
    }
    if ((ins & 0xfc000003) === 0x48000001) calls.push(address + ((ins & ~3) << 6 >> 6))
  }
  assert.fail('Missing return from title replacement')
})
