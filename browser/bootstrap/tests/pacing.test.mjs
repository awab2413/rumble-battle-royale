import assert from 'node:assert/strict'
import test from 'node:test'
import { installPacing } from '../pacing.mjs'

const title = 0x80119460
const cave = title + 0x500
const hook = 0x8019dd7c
const prepare = 0x8019dd28
const frameStep = 0x80015000 // simulated SDA word
const update = 0x8019dcf0
const waitVI = 0x801afc90
const base = 0x1000
const offset = p => base + p - 0x80000000

function image() {
  const dol = Buffer.alloc(0x30100)
  for (const [i, start] of [0x80110000, 0x80190000, 0x801a0000].entries()) {
    const from = 0x100 + i * 0x10000
    dol.writeUInt32BE(from, 4 * i)
    dol.writeUInt32BE(start, 72 + 4 * i)
    dol.writeUInt32BE(0x10000, 144 + 4 * i)
  }
  dol.writeUInt32BE(0x38b6ffff, 0x100 + 0x1dd7c)
  dol.writeUInt32BE(0x81940000, 0x100 + 0x1dd28)
  const heap = Buffer.from(new SharedArrayBuffer(0x1b2008), 8)
  for (let i = 0; i < 3; i++) {
    const from = dol.readUInt32BE(i * 4)
    heap.set(dol.subarray(from, from + 0x10000), offset(dol.readUInt32BE(72 + 4 * i)))
  }
  const read = p => heap.readUInt32BE(offset(p))
  const write = (p, word) => heap.writeUInt32BE(word, offset(p))
  write(title, 0x9421ff80)
  return { heap, read, write, install: () => installPacing(heap, base, dol) }
}

test('pacing defaults to off and clearing the period resets skipped draws', () => {
  const loop = image(), { write } = loop
  const setPeriod = loop.install()
  assert.deepEqual(setPeriod.stats(), { period: 0, remaining: 0, skipped: 0, visits: 0 })
  for (const invalid of [-1, 1, 2.5, 6, '2', null]) assert.throws(() => setPeriod(invalid), /period/)
  setPeriod(4)
  write(cave + 0x104, 2)
  write(cave + 0x108, 8)
  write(cave + 0x10c, 32)
  setPeriod(4)
  assert.deepEqual(setPeriod.stats(), { period: 4, remaining: 2, skipped: 8, visits: 32 })
  setPeriod(0)
  assert.deepEqual(setPeriod.stats(), { period: 0, remaining: 0, skipped: 0, visits: 32 })
  // Simulate an in-flight game update completing just after the disable.
  write(cave + 0x104, 1)
  write(cave + 0x108, 9)
  assert.equal(step(loop), 0)
  assert.deepEqual(setPeriod.stats(), { period: 0, remaining: 0, skipped: 0, visits: 33 })
})

test('a mismatched title, cave, video call or game loop blocks all writes', () => {
  for (const p of [title, cave, cave + 0x10c, hook, prepare, update, waitVI]) {
    const { heap, write, install } = image()
    write(p, 0xfeed)
    const before = Buffer.from(heap)
    assert.throws(install, /did not match/)
    assert.deepEqual(heap, before)
  }
})

// Execute just the integer instructions emitted by the pacing hook, with a
// simulated VI wait. Fail on unexpected instructions, destinations or loops.
function step({ read, write }, { prepared = 1, updates = 1, resync = 0, elapsed = 50, site = hook } = {}) {
  const regs = new Uint32Array(32)
  regs[13] = frameStep + 0x4914
  regs[20] = title
  regs.set([prepared, updates, resync, 50, elapsed], 21)
  let pc = site, cmp, waits = 0
  for (let n = 0; n < 50; n++) {
    if (pc === prepare + 4) {
      assert.equal(site, prepare)
      assert.equal(regs[12], read(title))
      assert.equal(waits, 0)
      return read(frameStep)
    }
    if (pc === update || pc === hook + 4) {
      assert.equal(site, hook)
      assert.equal(waits, Number(pc === update))
      if (!waits) assert.equal(regs[5], updates - 1)
      return waits
    }
    const word = read(pc), a = word >>> 16 & 31, b = word >>> 21 & 31
    const imm = word << 16 >> 16
    let next = pc + 4
    switch (word >>> 26) {
      case 15: regs[b] = imm << 16; break
      case 24: regs[a] = regs[b] | (word & 0xffff); break
      case 14: regs[b] = (a ? regs[a] : 0) + imm; break
      case 32: regs[b] = read(regs[a] + imm); break
      case 36: write(regs[a] + imm, regs[b]); break
      case 10: case 11: cmp = regs[a] - imm; break
      case 31: cmp = regs[a] - regs[word >>> 11 & 31]; break
      case 16: {
        const take = { 0x4080: cmp >= 0, 0x4181: cmp > 0, 0x4082: cmp !== 0, 0x4182: cmp === 0 }
        assert.ok(word >>> 16 in take)
        if (take[word >>> 16]) next = pc + imm
        break
      }
      case 18: {
        const target = pc + ((word & ~3) << 6 >> 6)
        if (word & 1) { assert.equal(target, waitVI); waits++ }
        else next = target
        break
      }
      default: assert.fail('Unexpected pacing instruction')
    }
    pc = next
  }
  assert.fail('Pacing hook did not return')
}

test('each combined update waits one retrace and keeps the requested draw ratio', () => {
  const loop = image(), setPeriod = loop.install()
  for (const [period, draws] of [[0, 60], [2, 30], [3, 40], [4, 45], [5, 20]]) {
    setPeriod(period)
    let skipped = 0, pending = 0
    for (let i = 0; i < 60; i++) {
      const updates = pending + 1
      const waited = step(loop, { prepared: updates, updates })
      skipped += waited
      pending = waited ? updates : 0
      assert.ok(pending <= (period === 5 ? 2 : 1))
    }
    assert.equal(pending, 0)
    assert.equal(skipped, 60 - draws)
    assert.equal(setPeriod.stats().skipped, skipped)
  }
})

test('three-step mode forces the second VI only after its own first wait', () => {
  const loop = image(), setPeriod = loop.install()
  const second = { prepared: 2, updates: 2 }
  setPeriod(5)
  assert.equal(step(loop, second), 0)
  assert.equal(step(loop), 1)
  assert.deepEqual(setPeriod.stats(), { period: 5, remaining: 1, skipped: 1, visits: 2 })
  assert.equal(step(loop, second), 1)
  assert.equal(step(loop, { prepared: 3, updates: 3 }), 0)
  assert.deepEqual(setPeriod.stats(), { period: 5, remaining: 0, skipped: 2, visits: 4 })
  for (const state of [{ prepared: 1 }, { resync: 1 }, { elapsed: 100 }, { updates: 3, prepared: 3 }]) {
    assert.equal(step(loop), 1)
    assert.equal(step(loop, { ...second, ...state }), 0)
    assert.equal(setPeriod.stats().remaining, 0)
    assert.equal(step(loop, second), 0)
  }
  assert.equal(step(loop), 1)
  setPeriod(0)
  assert.equal(step(loop, second), 0)
  assert.equal(setPeriod.stats().skipped, 0)
})

test('Prepare sees one UI tick only for the active pacing modes', () => {
  const loop = image(), setPeriod = loop.install()
  for (const period of [0, 2, 3, 4, 5, 0]) {
    setPeriod(period)
    loop.write(frameStep, 3)
    assert.equal(step(loop, { site: prepare }), period ? 1 : 3)
  }
})

test('paused, resynchronizing or already delayed frames keep their original draw', () => {
  const loop = image(), setPeriod = loop.install()
  setPeriod(2)
  for (const state of [{ prepared: 0 }, { updates: 2 }, { resync: 1 }, { elapsed: 100 }]) {
    assert.equal(step(loop, state), 0)
  }
  assert.equal(setPeriod.stats().skipped, 0)
})
