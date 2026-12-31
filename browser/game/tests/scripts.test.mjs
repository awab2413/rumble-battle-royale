import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { archive, patchScripts, readContent } from '../content.mjs'
import { u8 } from './fixtures.mjs'

const offset = 0x1b27d80
const base = 0x90000000 + offset
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const oracle = fileURLToPath(new URL('./native.py', import.meta.url))
const native = (...args) => JSON.parse(execFileSync('python3', ['-B', oracle, ...args], { encoding: 'utf8' }))

function mount(scripts) {
  const mem2 = Buffer.from(new SharedArrayBuffer(8 + offset + scripts.length + 1), 8)
  mem2.set(scripts, offset)
  mem2[offset - 1] = 0xaa
  mem2[mem2.length - 1] = 0xbb
  const live = mem2.subarray(offset, -1)
  const patch = edits => patchScripts(mem2, { scripts, files: archive(scripts) }, edits)
  return { live, mem2, patch }
}

function pkc(size = 80) {
  const bytes = Buffer.alloc(size, 0x55)
  bytes.writeUInt32BE(0x706b1a20)
  return bytes
}

test('reject an unaligned archive before comparing or editing words', () => {
  const scripts = Buffer.concat([u8({ 'a.pkc': pkc() }), Buffer.of(0)])
  const { live, patch } = mount(scripts)
  assert.throws(() => patch({ a: [[32, [9]]] }), /Unexpected US/)
  assert.deepEqual(live, scripts)
})

test('script installation waits for a full archive match and never patches twice', () => {
  const scripts = u8({ 'a.pkc': pkc(), 'b.pkc': pkc() })
  const original = Buffer.from(scripts)
  const { live, mem2, patch } = mount(scripts)
  const edits = { a: [[32, [1, 2, 3, 4]]], b: [[78, [5, 6]]] }
  for (const at of [0, 41, 95, live.length - 10, live.length - 1]) {
    live[at] ^= 1
    const before = Buffer.from(live)
    assert.equal(patch(edits), null)
    assert.deepEqual(live, before)
    live[at] ^= 1
  }
  const a = scripts.readUInt32BE(48), b = scripts.readUInt32BE(60)
  assert.deepEqual(patch(edits), { a: base + a, b: base + b })
  const expected = Buffer.from(scripts)
  expected.writeUInt32BE(0x01020304, a + 32)
  expected.writeUInt16BE(0x0506, b + 78)
  assert.equal(patch(edits), null)
  assert.deepEqual(live, expected)
  assert.deepEqual(scripts, original)
  assert.equal(mem2[offset - 1], 0xaa)
  assert.equal(mem2.at(-1), 0xbb)
})

test('a missing script, bad signature, header write or file overrun aborts the whole patch', () => {
  const scripts = u8({ 'first.pkc': pkc(), 'second.pkc': pkc(), 'bad.pkc': Buffer.alloc(80) })
  const { live, patch } = mount(scripts)
  for (const [target, at] of [['missing', 32], ['bad', 32], ['second', 31], ['second', 79]]) {
    const edits = { first: [[32, [0, 0]]], [target]: [[at, [1, 2]]] }
    assert.throws(() => patch(edits), /Unexpected US WiiWare game content/)
    assert.deepEqual(live, scripts)
  }
})

test('generated mod edits target attacks, player damage, four arenas and six entry scripts', () => {
  const stages = ['battle_02', 'battle_04', 'battle_06', 'battle_08']
  const entries = ['battle_01', 'terminal_03', 'terminal_A01', 'terminal_B01', 'terminal_C01', 'terminal_S01']
  const names = ['CPlayerPii', 'CWaza', ...stages, ...entries]
  const scripts = u8(Object.fromEntries(names.map(name => [name + '.pkc', pkc(65536)])))
  const { live, patch } = mount(scripts)
  const targets = patch(native())
  assert.deepEqual(Object.keys(targets).sort(), names.sort())
  const files = archive(live)
  const word = (name, pc) => files.get(name + '.pkc').readUInt32BE(32 + 4 * pc)
  for (const name of names) {
    const file = files.get(name + '.pkc')
    assert.equal(targets[name], base + file.byteOffset - live.byteOffset)
    assert.deepEqual(file.subarray(0, 32), pkc(32))
  }
  assert.equal(word('CWaza', 0x131c), 0x1c000346)
  assert.equal(word('CPlayerPii', 0x2b5c), 0x1c000346)
  for (const name of stages) {
    assert.equal(word(name, 0x1573), 0x1a0011bd)
    const text = files.get(name + '.pkc').subarray(32 + 30124, 32 + 30124 + 26)
    assert.equal(Buffer.from(text).swap16().toString('utf16le'), '\0KO\0P{1} WON\0')
  }
  for (const name of entries) {
    const early = name === 'battle_01' || name === 'terminal_03'
    assert.equal(word(name, 0x15a3), early ? 0x1c001b33 : 0x1c001b35)
  }
})

// Optional local parity check. Neither the user's file nor derived data is saved.
const app = process.env.RUMBLE_WPSE_APP
test('US content matches the desktop mod', { skip: !app && 'requires RUMBLE_WPSE_APP' }, async t => {
  const { names, moves, scripts, files } = readContent(readFileSync(app))
  const reference = native(app)
  await t.test('all species and move labels match src/assets.py in order', () => {
    const summary = lines => [lines.length, digest(JSON.stringify(lines))]
    assert.deepEqual(summary(names), reference.monNames)
    assert.deepEqual(summary(moves), reference.moves)
  })
  await t.test('every patched PKC and the full archive match the native patch functions', () => {
    assert.equal(digest(scripts), reference.original)
    const { live, mem2 } = mount(scripts)
    const targets = patchScripts(mem2, { scripts, files }, native())
    const final = archive(live)
    const changed = {}
    for (const [name, address] of Object.entries(targets)) {
      changed[name] = [address - base, digest(final.get(name + '.pkc'))]
    }
    assert.deepEqual(changed, reference.changed)
    assert.equal(digest(live), reference.patched)
    assert.equal(digest(scripts), reference.original)
  })
})
