// Optional US v1 battle pacing. Install only after the title replacement,
// before the CPU caches RunGameLoop. The worker only changes control words
// during play. All VI waits and calls to the game run on its normal thread.
// For 60 updates, periods 0, 2, 3, 4 and 5 target 60, 30, 40, 45 and 20 draws.
// stats().skipped counts forced VI waits, excluding natural catch-up.
const title = 0x80119460
const cave = title + 0x500
const control = cave + 0x100
const hook = 0x8019dd7c
const prepare = 0x8019dd28
const update = 0x8019dcf0
const waitRetrace = 0x801afc90
const displaced = 0x38b6ffff // addi r5,r22,-1
const loadCallback = 0x81940000 // lwz r12,0(r20)
const branch = (from, to) => 0x48000000 | ((to - from) & 0x03fffffc)
const swap = x => (x >>> 24 | x >>> 8 & 0xff00 | x << 8 & 0xff0000 | x << 24) >>> 0

function makeRoutine() {
  const words = [], labels = {}, branches = []
  const pc = () => cave + 4 * words.length
  const emit = (...values) => words.push(...values)
  const mark = name => { labels[name] = words.length }
  function go(name, condition = 0x48000000) {
    branches.push([words.length, name])
    emit(condition)
  }
  const beq = 0x41820000, bne = 0x40820000, bgt = 0x41810000
  const pointAtControl = () => emit(0x3d800000 | control >>> 16, 0x618c0000 | (control & 0xffff))
  // r12 points at {period, remaining, forced waits, visits}. For period 5
  // remaining is 1 only between the first and second planned VI waits.
  // Preserve r20–r31, including the game's own budget and retrace counters.
  pointAtControl()
  emit(0x80ec000c, 0x38e70001, 0x90ec000c) // visits++
  emit(0x80cc0000, 0x28060002)
  go('active', 0x40800000) // period >= 2
  // Complete a disable even if the worker changed the control word halfway
  // through a previous skip. The game thread owns the ongoing counts.
  emit(0x38e00000, 0x90ec0004, 0x90ec0008)
  go('draw')
  mark('active')
  emit(0x28060005) // period > 5
  go('draw', bgt)
  emit(0x2c170000) // resync
  go('finish', bne)
  emit(0x7c19c000) // elapsedTicks > budgetTicks
  go('finish', bgt)
  emit(0x7c15b000) // rendered != updates, including any paused iteration
  go('finish', bne)
  emit(0x2c060005)
  go('triple', beq)
  emit(0x2c160001) // Periods 2–4 can only skip the first draw.
  go('draw', bne)
  emit(0x80ec0004, 0x2c070000)
  go('pair', beq)
  emit(0x38e7ffff, 0x90ec0004) // remaining--
  go('draw')
  mark('pair')
  emit(0x38e6fffe) // remaining = period - 2
  go('wait')
  mark('triple')
  // A second forced wait is safe only if we inserted the first. Natural
  // catch-up can reach the hook with two or more updates already complete.
  emit(0x2c160001)
  go('first', beq)
  emit(0x2c160002)
  go('clear', bne)
  emit(0x80ec0004, 0x2c070001)
  go('clear', bne)
  emit(0x38e00000)
  go('wait')
  mark('first')
  emit(0x38e00001)
  mark('wait')
  emit(0x90ec0004)
  emit(0x80ec0008, 0x38e70001, 0x90ec0008) // skipped++
  // The original Present calls VIWaitForRetrace. Wait for that same interrupt
  // here before re-entering the stock catch-up loop. Otherwise the second
  // UpdatePad could run before its 60 Hz alarm has sampled the next input.
  emit(branch(pc(), waitRetrace) | 1)
  emit(branch(pc(), update))
  mark('finish')
  emit(0x2c060005)
  go('draw', bne)
  mark('clear')
  emit(0x38e00000, 0x90ec0004)
  mark('draw')
  emit(displaced)
  emit(branch(pc(), hook + 4))

  // Prepare runs once per logical update. Its HP trail and enemy info
  // countdown read gFrameStep left from the last draw. Give them one tick
  // while pacing. RunGameLoop stores the true rendered count at 0x8019ddf4
  // afterwards, so effect and animation catch-up still sees every tick.
  const beforePrepare = pc()
  pointAtControl()
  emit(0x80ec0000, 0x38e7fffe, 0x28070003) // unsigned(period - 2) > 3
  go('resume', bgt)
  emit(0x38000001, 0x900db6ec) // gFrameStep = 1
  mark('resume')
  emit(loadCallback, branch(pc() + 4, prepare + 4))
  for (const [i, name] of branches) {
    if (!(labels[name] > i)) throw Error('Invalid pacing branch.')
    words[i] |= (labels[name] - i) * 4
  }
  if (pc() > control) throw Error('Pacing routine exceeds reserved title space.')
  while (pc() < control) emit(0)
  emit(0, 0, 0, 0)
  return { words, beforePrepare }
}

export function installPacing(heap, base, dol) {
  const address = p => base + p - 0x80000000
  const view = new DataView(dol.buffer, dol.byteOffset, dol.byteLength)
  const ram = new DataView(heap.buffer, heap.byteOffset, heap.byteLength)
  function matches(p, size) {
    const dest = address(p)
    if (dest < 0 || (heap.byteOffset + dest) % 4 || dest + size > heap.length) return false
    for (let i = 0; i < 7; i++) {
      const start = view.getUint32(72 + i * 4)
      if (p >= start && p + size <= start + view.getUint32(144 + i * 4)) {
        const from = view.getUint32(i * 4) + p - start
        return from + size <= dol.length &&
          dol.subarray(from, from + size).every((b, j) => heap[dest + j] === b)
      }
    }
    return false
  }
  const { words: routine, beforePrepare } = makeRoutine()
  if (!matches(cave, routine.length * 4) || !matches(update, hook + 4 - update) ||
      !matches(waitRetrace, 4) || ram.getUint32(address(hook)) !== displaced ||
      ram.getUint32(address(prepare)) !== loadCallback ||
      ram.getUint32(address(title)) !== 0x9421ff80) {
    throw Error('Game loop or replacement title did not match US v1.')
  }
  const at = (p, n) => new Uint32Array(heap.buffer, heap.byteOffset + address(p), n)
  const code = at(cave, routine.length), counters = at(control, 4)
  routine.forEach((word, i) => Atomics.store(code, i, swap(word)))
  Atomics.store(at(prepare, 1), 0, swap(branch(prepare, beforePrepare)))
  Atomics.store(at(hook, 1), 0, swap(branch(hook, cave)))

  const read = i => swap(Atomics.load(counters, i))
  function setPeriod(n) {
    if (![0, 2, 3, 4, 5].includes(n)) throw Error('Expected pacing period 0, 2, 3, 4 or 5.')
    if (n && read(0) === n) return
    Atomics.store(counters, 0, 0)
    Atomics.store(counters, 1, 0)
    Atomics.store(counters, 2, 0)
    if (n) Atomics.store(counters, 0, swap(n))
  }
  setPeriod.stats = () => ({ period: read(0), remaining: read(1), skipped: read(2), visits: read(3) })
  return setPeriod
}
