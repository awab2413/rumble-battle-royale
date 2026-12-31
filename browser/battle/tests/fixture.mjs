// Synthetic objects for the worker contract. No game, save file or emulator.
import { Memory, PLAYER, ACTOR } from '../memory.mjs'
import { Battle } from '../index.mjs'

export function fixture({ shared = false, count = 24 } = {}) {
  const BufferType = shared ? SharedArrayBuffer : ArrayBuffer
  const bytes = n => new Uint8Array(new BufferType(n + 32), 16, n)
  const views = { mem1: bytes(24 << 20), mem2: bytes(64 << 20) }
  const m = new Memory(views)
  const w = (p, ...words) => words.forEach((word, i) => m.write(p + i * 4, word))
  const f = (p, x) => {
    const view = p < 0x90000000 ? m.one : m.two
    view.setFloat32(p & 0x0fffffff, x)
  }
  const session = 0x80100000, manager = 0x91600000, map = 0x80200000
  const id = 0x91600100, dialog = 0x91a00000, multi = 0x80601000, box = 0x92100000
  const player = i => 0x80110000 + 0x1000 * i
  const actor = i => 0x91500000 + 0x1000 * i
  const list = i => (i % 2 ? 0x91100000 : 0x81200000) + 0x1000 * i
  const row = (i, j) => 0x91800000 + 0x10000 * i + j * 0x20
  const toy = j => 0x92200000 + j * 0x100
  const ctrl = j => toy(j) + 0x80
  const dex = j => toy(j) + 0x90
  const names = ['?'], moves = ['-', 'First', 'Second']
  w(0x804b9000, session)
  w(session + 0xc4c, manager)
  w(manager + 0x20, map)
  w(map + 12, id)
  w(id, 0x01040001)
  w(map + 0x60, dialog)
  w(dialog, 0x8039f9a8, dialog)
  w(dialog + 0x2c, multi)
  w(multi + 0x84, 4)
  w(session + 0x3c, box)
  const head = box + 12
  const node = j => box + 32 + j * 16
  w(head, node(0))
  for (let j = 0; j < count; j++) {
    const t = toy(j)
    const species = j % 16 + 1
    names[species] = 'Toy ' + species
    w(node(j), j === count - 1 ? head : node(j + 1), 0, t, ctrl(j))
    w(t, t, ctrl(j))
    w(ctrl(j) + 4, 3)
    w(t + 0x10, dex(j), 0, 1, j % 2 ? 0 : 2)
    w(dex(j), species << 23)
    w(t + 0x54, 500 + j)
    w(t + 0x64, 300 + j, 0, 500 + j)
  }

  function select(i, index) {
    const j = (index + count) % count
    w(list(i) + 0x154, j, j - (j % 6))
    w(list(i) + 0x170, row(i, j))
  }
  function join(i, enabled = true) { w(player(i) + 0x10, enabled ? 1 << 24 : 0) }
  function lock(i, t) { w(player(i) + 0x30, t, t ? m.word(t + 4) : 0) }
  function spawn(i, t, x = 0, z = 0) {
    join(i)
    lock(i, 0)
    w(player(i) + 0x28, t, m.word(t + 4))
    w(player(i) + 0x60, actor(i))
    w(actor(i), ACTOR)
    w(actor(i) + 0x14, 1)
    w(actor(i) + 0xfc, t)
    f(actor(i) + 0x30, x)
    f(actor(i) + 0x38, z)
  }
  for (let i = 0; i < 4; i++) {
    const data = 0x91b00000 + 0x1000 * i, rows = 0x91c00000 + 0x4000 * i
    w(session + 0x44 + 8 * i, player(i))
    w(player(i), PLAYER)
    w(dialog + 0xc + 8 * i, data)
    w(data, dialog, 2, i)
    w(data + 0xa4, list(i))
    w(list(i), 0x8039e2a8, list(i))
    w(list(i) + 0x140, 6, 0, rows, count)
    w(list(i) + 0x160, 6)
    for (let j = 0; j < count; j++) {
      w(rows + j * 8, row(i, j))
      w(row(i, j), 0x803af3b8, 0, toy(j), ctrl(j), i)
    }
    select(i, i)
  }
  join(0)

  // Only signatures and changed words required by each hook.
  w(0x80097e8c, 0x38810028, 0x4bff17f1, 0, 0, 0x48060665)
  w(0x801b191c, 0x4e800020, 0xc0030b94)
  w(0x801b199c, 0x901b0058, 0xabcddcba)
  const scripts = { CPlayerPii: 0x90200000 }
  const code = scripts.CPlayerPii + 32
  w(scripts.CPlayerPii, 0x706b1a20, 1024, 61272)
  w(code + 4 * 0x343, 0x1c000421)
  w(code + 4 * 0x31b0, 0x27000000, 0x1a000a4c)
  w(code + 4 * 0x295a, 0x27000000, 0x1b0001de, 0, 0x0a000044)
  w(code + 4 * 0x37fc, 0x1a001dc0, 0, 0x19ff0002)
  w(code + 4 * 0x35b9, 0x19010003)
  w(code + 4 * 0x366, 0x19010001, 0, 0, 0, 0x19010001)
  const gates = []
  for (let i = 0; i < 4; i++) {
    const header = (i === 3 ? 0x81000000 : 0x91200000) + i * 0x10000
    scripts['battle_0' + (i * 2 + 2)] = header
    const gate = header + 32 + 4 * 0x1235
    gates.push(gate)
    w(header, 0x706b1a20, 1024, 30124)
    w(gate - 12, 0x19010002, 0x40000001, 0x0d000000, 0x1d001246, 0x1b00007b)
  }
  let seed = 35164
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000
  const battle = new Battle({ ...views, scripts, names, moves, random })

  // Stand in for the original menu consuming the output mask one frame later.
  let previous = [0, 0, 0, 0]
  function menu(pads = []) {
    const out = battle.step(pads)
    for (let i = 0; i < 4; i++) {
      const pressed = out[i] & ~previous[i]
      const index = m.word(list(i) + 0x154)
      if (!m.enabled(i)) {
        if (pressed & 256) join(i)
      } else if (m.lock(i)) {
        if (pressed & 512) lock(i, 0)
      } else if (pressed & 512) join(i, false)
      else if (pressed & 1) select(i, index + 1)
      else if (pressed & 2) select(i, index - 1)
      else if (pressed & 256) lock(i, m.word(0x801b1980 + i * 8) || toy(index))
    }
    previous = out
    return out
  }
  function frames(n) { for (let j = 0; j < n; j++) menu() }
  return {
    views, m, w, f, map, id, dialog, multi, player, actor, list, row, toy, ctrl, dex,
    count, code, scripts, gates, select, join, lock, spawn, battle, menu, frames
  }
}
