// WPSE01 v1. Install after WAD and DOL verification.
// Pick two ordinary level-up moves from each species' own script row. Rumble's
// move numbers differ from those in the main series. These are row positions,
// so the actual move IDs remain in the player's local WazaTableData.pkc.
export function freshToys(wazaBytes) {
  const picks = new Map([
    [25, [6, 4]], [3, [7, 2]], [6, [12, 0]], [9, [9, 7]],
    [39, [4, 9]], [54, [4, 5]], [59, [7, 2]], [65, [4, 7]],
    [68, [3, 9]], [94, [8, 6]], [95, [6, 9]], [123, [8, 7]],
    [130, [4, 5]], [131, [9, 6]], [133, [5, 6]], [143, [7, 3]],
    [149, [2, 6]], [389, [0, 7]], [392, [3, 5]], [395, [6, 10]],
    [398, [6, 3]], [405, [3, 8]], [445, [7, 5]], [448, [9, 5]],
  ])
  const badTable = () => { throw Error('Unexpected US level-up move table.') }
  if (!wazaBytes || wazaBytes.byteLength < 32) badTable()
  const view = new DataView(wazaBytes.buffer, wazaBytes.byteOffset, wazaBytes.byteLength)
  if (view.getUint32(0) !== 0x706b1a20 ||
      view.getUint32(8) !== view.byteLength - 32 || view.byteLength % 4) badTable()
  const code = Uint32Array.from({ length: view.getUint32(8) / 4 }, (_, i) => view.getUint32(32 + 4 * i))
  const toys = []
  for (let i = 1; i < code.length; i++) {
    // GetPiiProp(species).SetWazaLevelForAllFormno(..., -6, level, move, ...)
    if (code[i] !== 0x280001ff || code[i + 1] !== 1) continue
    const species = code[i - 1] - 0x40000000
    if (!picks.has(species)) continue
    const end = code.indexOf(0x28000215, i + 2)
    const start = code.indexOf(0x40fffffa, i + 2)
    if (start < 0 || start >= end || code[end + 1] !== end - i - 1) badTable()
    const [first, second] = picks.get(species).map(index => {
      const k = start + 1 + index * 2
      const level = code[k] - 0x40000000
      const move = code[k + 1] - 0x40000000
      if (k + 1 >= end || !(level >= 1 && level <= 100 && move >= 1 && move <= 0xffff)) badTable()
      return move
    })
    if (first === second) badTable()
    toys.push({ species, first, second })
    picks.delete(species)
  }
  if (picks.size) badTable()
  return toys
}

// One allocation in temporary Wii memory for the custom match particles.
// Keep its address after the 24 roster entries in the verified title span.
const titleEntry = 0x80119460, slotStatus = titleEntry + 0x200
export const GUARD_STORAGE = slotStatus + 16 + 24 * 12
export const GUARD_BYTES = 0xa0000

export function guardAllocation(mem) {
  if (mem.word(slotStatus) !== 2 || mem.word(slotStatus + 4) !== 24) return 0
  const base = mem.word(GUARD_STORAGE)
  // The title allocates from MEM1, past the loaded executable and globals.
  return mem.valid(base) && base >= 0x80500000 && base + GUARD_BYTES <= 0x81800000 ? base : 0
}

export function installFreshSlot(heap, base, dol, wazaBytes, teamMode = false) {
  const toys = freshToys(wazaBytes)
  const entry = titleEntry // CTitleSession::Run, after the save manager has finished loading.
  const header = slotStatus
  const mem = base + entry - 0x80000000
  const code = []
  const emit = (...words) => code.push(...words)
  const pc = () => entry + code.length * 4
  const call = target => emit(0x48000001 | ((target - pc()) & 0x03fffffc))
  // All allocation, object construction and vector writes run on the game's
  // own fiber. Leave CMain::RunSession, CGameSession and CPiiBox::Create intact.
  emit(0x9421ff80, 0x7c0802a6, 0x90010084, 0xbf810070) // Frame, save LR and r28-r31
  emit(0x3fe00000 | header >>> 16, 0x63ff0000 | (header & 0xffff)) // r31 -> status
  emit(0x38000001, 0x901f0000) // Started
  call(0x8019e890) // YieldFiberStarted
  // Reproduce the title's single Wii Remote controller assignment. SetControllers
  // copies the temporary vector {data, 1, 1} before the stack space is reused.
  emit(0x38600001, 0x38800000)
  call(0x80124a20) // GetController(TYPE_WII_REMOTE, 0)
  emit(0x90610034, 0x38010034, 0x90010028, 0x38000001, 0x9001002c, 0x90010030)
  call(0x80124a50) // GetControllerTable
  emit(0x38810028)
  call(0x8006ec10) // CControllerComposition::SetControllers
  emit(0x38600000)
  call(0x80167e60) // SetCurrentSlot(0)
  emit(0x38600000)
  call(0x80167e10) // GetSaveData(0)
  emit(0x907f0008)
  call(0x80160cc0) // SlotData::GetPiiPersonalData
  emit(0x7c7e1b78, 0x80030004) // r30 -> vector, r0 = size
  // Stock RefreshSlots also treats a slot with nonzero play time as used.
  emit(0x80bf0008, 0x80c512e0, 0x7c003378, 0x80c512e4, 0x7c003379) // size | mTime.hi | mTime.lo
  const existing = code.length
  emit(0) // bne finish. Never replace an existing roster.
  if (teamMode) {
    // Allocate once on the title fiber, before the selector checkpoint.
    // The allocation belongs to this game session and survives rematches.
    emit(0x3c600000 | (GUARD_BYTES >>> 16))
    call(0x801b1450) // operator new
    emit(0x907f0000 | (GUARD_STORAGE - header), 0x7fc3f378) // store, restore vector in r3
  }
  emit(0x38800000 | toys.length)
  call(0x800b4000) // vector<SD_PiiPersonalData>::reserve
  emit(0x38610028)
  call(0x800b3180) // SD_PiiPersonalData ctor zeroes all 44 data bytes
  emit(0x3bbf0010, 0x3b800000 | toys.length) // r29 -> packed toy, r28 = remaining
  const loop = pc()
  emit(0x801d0000, 0x9001002c) // species:9, form:5, sex:2, first move:16
  emit(0x801d0004, 0x90010030) // second move:16, level:16
  emit(0x801d0008, 0x90010040) // independent random seed
  emit(0x7fc3f378, 0x38810028)
  call(0x800b4310) // vector<SD_PiiPersonalData>::push_back(const &)
  emit(0x3bbd000c, 0x379cffff) // next toy, addic. r28,r28,-1
  emit(0x40820000 | ((loop - pc()) & 0xfffc))
  // CGameSession.pkc grants the tutorial starter unless flag 1 is set.
  // terminal_C01.pkc uses flags 2–4 for its tutorial and locked exits.
  // CEvent_door_open also sets flag 5 and the Terminal's map flag 8 after
  // the power-threshold announcement. Set both so it cannot cover the selector.
  for (const flag of [1, 2, 3, 4, 5]) {
    emit(0x38600000 | flag, 0x38800001)
    call(0x80165c00) // SetFlag(flag, 1)
  }
  // SlotData + 0x18 + 4 * (1 * 8 * 10 + 1) = mMapRecords[0][1][0][1].
  emit(0x80bf0008, 0x8005015c, 0x60000008, 0x9005015c)
  // On subsequent title returns leave any existing slot data untouched.
  code[existing] = 0x40820000 | ((code.length - existing) * 4)
  emit(0x801e0004, 0x901f0004, 0x801e0000, 0x901f000c) // count, vector data
  emit(0x38000002, 0x901f0000) // Ready to let the stock game session import this slot
  emit(0xbb810070, 0x80010084, 0x7c0803a6, 0x38210080, 0x4e800020)

  if (pc() > header) throw Error('Fresh slot code overlaps its roster.')
  while (pc() < header) emit(0)
  emit(0, 0, 0, 0)
  for (const { species, first, second } of toys) {
    // Form 0, level 40, no prefix or bonuses. The game assigns a trainer ID,
    // unique creation times, HP, attack, defense, speed and strength.
    emit((species << 23) | first, (second << 16) | 40, 0x52420000 | species)
  }
  if (teamMode) {
    if (pc() !== GUARD_STORAGE) throw Error('The roster overlaps the effect pointer.')
    emit(0)
  }
  // Require all three spans to match the authenticated DOL before writing.
  const bytes = code.length * 4
  const view = new DataView(dol.buffer, dol.byteOffset, dol.byteLength)
  function matches(address, length, expected) {
    const dest = base + address - 0x80000000
    if (dest < 0 || (heap.byteOffset + dest) % 4 || dest + length > heap.length) return false
    for (let i = 0; i < 7; i++) {
      const start = view.getUint32(72 + i * 4)
      if (start <= address && address + length <= start + view.getUint32(144 + i * 4)) {
        const offset = view.getUint32(i * 4) + address - start
        return offset + length <= dol.length && view.getUint32(offset) === expected &&
          dol.subarray(offset, offset + length).every((b, j) => heap[dest + j] === b)
      }
    }
    return false
  }
  const waits = [0x801185d8, 0x801187d8]
  if (bytes > 0xa9c || !matches(entry, bytes, 0x9421ff40) ||
      !waits.every(address => matches(address, 4, 0x2c1e04b0))) {
    throw Error('US title session did not match the loaded executable.')
  }
  const words = new Uint32Array(heap.buffer, heap.byteOffset + mem, code.length)
  const swap = x => (x >>> 24 | x >>> 8 & 0xff00 | x << 8 & 0xff0000 | x << 24) >>> 0
  // Commit the entry instruction last, before the boot sequence reaches the title.
  for (let i = words.length - 1; i >= 0; i--) Atomics.store(words, i, swap(code[i]))
  // Keep the reminder, its 60-frame display and loading motions. Shorten both
  // CStrapReminder::WaitForButton loops from 1200 frames to one. No fake input.
  for (const address of waits) {
    const target = new Uint32Array(heap.buffer, heap.byteOffset + mem + address - entry, 1)
    Atomics.store(target, 0, swap(0x2c1e0001))
  }
  const read = i => swap(Atomics.load(words, (header - entry) / 4 + i))
  return () => ({ stage: read(0), count: read(1), slot: read(2), data: read(3) })
}
