// Native multiplayer selector. Unlike the desktop snapshot, a freshly booted
// game can put its dialog, player lists and toy rows anywhere in MEM1 or MEM2.
import { Memory } from './memory.mjs'

const DIALOG = 0x8039f9a8
const LIST = 0x8039e2a8
const SITE = 0x80097e8c
const CAVE = 0x801b1920
const LEADS = 0x801b1980

function branch(from, to) { return 0x48000000 | ((to - from) & 0x03fffffc) }

// At accept time, redirect the selector's own shared_ptr assignment to the
// first party member. The game still acquires and releases each reference.
const HOOK = [
  0x80be0008, 0x54a51838, 0x3ca5801b, 0x38851980, // r4 = LEADS + 8 * seat
  0x80a40000, 0x2c050000, 0x40820008,
  0x38810028,                                    // no lead, keep native choice
  branch(CAVE + 32, SITE + 4)
]

function findDialog(mem) {
  const map = mem.map()
  if (!map) return 0
  const isDialog = p => mem.word(p) === DIALOG && mem.word(p + 4) === p
  const dlg = mem.word(map + 0x60)
  if (isDialog(dlg)) return dlg
  for (let offset = 0x1c; offset < 0xc0; offset += 4) {
    const p = mem.word(map + offset)
    if (isDialog(p)) return p
  }
  return 0
}

function isList(mem, p) {
  return mem.word(p) === LIST && mem.word(p + 4) === p &&
    mem.word(p + 0x140) === 6 && mem.word(p + 0x160) === 6
}

function findList(mem, dialog, i) {
  // CDlgPiiSelector.mDataPerPlayer[i] -> CDataPerPlayer.mPiiList.
  const data = mem.word(dialog + 0xc + 8 * i)
  if (!data || mem.word(data) !== dialog ||
      mem.word(data + 4) !== 2 || mem.word(data + 8) !== i) return 0
  const list = mem.word(data + 0xa4)
  if (isList(mem, list)) return list
  for (let off = 0x60; off < 0xc0; off += 4) {
    const p = mem.word(data + off)
    if (isList(mem, p)) return p
  }
  return 0
}

function selectedRow(mem, list) {
  if (!list) return 0
  const index = mem.word(list + 0x154)
  if (index >= mem.word(list + 0x14c)) return 0
  return mem.word(mem.word(list + 0x148) + index * 8)
}

function rowToy(mem, row, i) {
  if (!row || mem.word(row + 16) !== i) return 0
  const t = mem.word(row + 8)
  return mem.validToy(t) && mem.word(row + 12) === mem.word(t + 4) ? t : 0
}

// The bootstrap can poll this even while the map is loading. It never writes
// memory or scans the heap. A nonzero multi means the join screen is present.
export function inspectSelector(views) {
  const mem = views instanceof Memory ? views : new Memory(views)
  const dialog = findDialog(mem)
  const multi = mem.word(dialog + 0x2c)
  const players = mem.word(multi + 0x84)
  let enabled = 0
  for (let i = 0; i < 4; i++) if (mem.enabled(i)) enabled |= 1 << i
  const list = findList(mem, dialog, 0)
  const highlight = rowToy(mem, selectedRow(mem, list), 0)
  const first = mem.word(mem.word(mem.boxHead()) + 8)
  const rosterReady = mem.validToy(first) && !!mem.power(first)
  const ready = !!(multi && players >= 1 && players <= 4 &&
    mem.word(multi) === 0 && (enabled & 1) && highlight && rosterReady)
  return { mapID: mem.mapID(), dialog, multi, players, enabled, list, highlight, rosterReady, ready }
}

export class Selector {
  constructor(mem, rosterCount) {
    this.mem = mem
    this.rosterCount = rosterCount
    this.dialog = findDialog(mem)
    this.multi = mem.word(this.dialog + 0x2c)
    this.lists = Array.from({ length: 4 }, (_, i) => findList(mem, this.dialog, i))
    if (!this.lists[0]) {
      // Fallback for the selector snapshot. Match the owner from a live row,
      // never allocation order, and do this once at restore.
      for (const p of mem.find(LIST)) {
        if (!isList(mem, p)) continue
        const row = selectedRow(mem, p)
        const i = mem.word(row + 16)
        if (i < 4 && !this.lists[i] && rowToy(mem, row, i)) this.lists[i] = p
      }
    }
    this.installed = this.install()
  }

  // CDlgPiiSelector::UpdateEntrance accepts the + edge only in state 1.
  // A missing dialog at restore means an older snapshot or synthetic fixture.
  // Once a known dialog closes, never treat it as a fallback selector.
  entranceState() {
    if (!this.multi) return null
    if (findDialog(this.mem) !== this.dialog || this.mem.word(this.dialog + 0x2c) !== this.multi) return 2
    return this.mem.word(this.multi)
  }

  install() {
    const m = this.mem
    if (!this.lists[0] || m.word(SITE + 4) !== 0x4bff17f1 ||
        m.word(SITE + 16) !== 0x48060665 || m.word(CAVE - 4) !== 0x4e800020) return false
    const installed = m.word(SITE) === branch(SITE, CAVE)
    if (installed) {
      if (!HOOK.every((word, i) => m.word(CAVE + i * 4) === word)) return false
    } else {
      if (m.word(SITE) !== 0x38810028 || m.word(CAVE) !== 0xc0030b94 ||
          m.word(LEADS + 28) !== 0x901b0058) return false
      HOOK.forEach((word, i) => m.write(CAVE + i * 4, word))
    }
    for (let i = 0; i < 8; i++) m.write(LEADS + 4 * i, 0)
    if (!installed) m.write(SITE, branch(SITE, CAVE))
    return true
  }

  setLead(i, toy = 0) {
    if (!this.installed || i < 0 || i >= 4 || (toy && !this.mem.validToy(toy))) return
    const p = LEADS + i * 8
    // The branch tests the pointer for availability. Publish that word last.
    this.mem.write(p, 0)
    this.mem.write(p + 4, toy ? this.mem.word(toy + 4) : 0)
    if (toy) this.mem.write(p, toy)
  }

  list(i) {
    if (!isList(this.mem, this.lists[i])) this.lists[i] = findList(this.mem, this.dialog, i)
    return this.lists[i]
  }

  highlighted(i) {
    const m = this.mem
    const list = this.list(i)
    if (!list) return 0
    // The game's last processed selection survives our temporary index change.
    const last = m.word(list + 0x170)
    return rowToy(m, last, i) || rowToy(m, selectedRow(m, list), i)
  }

  aim(i, target) {
    const current = this.highlighted(i)
    if (!current || !target) return 0
    if (current === target) return 256
    const m = this.mem
    const list = this.list(i)
    const rows = m.word(list + 0x148)
    const n = m.word(list + 0x14c)
    if (n !== this.rosterCount || n < 2 || m.word(m.word(rows) + 16) !== i ||
        rowToy(m, selectedRow(m, list), i) !== current) return 0
    for (let j = 0; j < n; j++) {
      const row = m.word(rows + j * 8)
      if (m.word(row + 8) !== target || rowToy(m, row, i) !== target) continue
      // Set the two adjacent indices only. A real D-pad press must complete
      // the final step, so the native UI sees every selection callback.
      const adjacent = j ? j - 1 : 1
      m.write(list + 0x154, adjacent)
      m.write(list + 0x158, adjacent - adjacent % 6)
      return j ? 1 : 2
    }
    return 0
  }
}
