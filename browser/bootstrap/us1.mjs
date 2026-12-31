export const rumbleWad = '3edf8518c33ea03a04a0c519ae586a29e9b40a32327be72623277773ac88f680'
const rumbleDol = 'ad1a59896d3ade6b2ac35c24faa578fb3cdf8c2e2d3a9040ba8784cd033053da'

export async function rumbleDigest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('')
}

// WPSE's Nintendo LZ stream. Keep the executable inside the local runtime.
function unpackExecutable(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const kind = bytes[0]
  let end = view.getUint32(0, true) >>> 8
  let i = 4
  if (!end) {
    end = view.getUint32(i, true)
    i += 4
  }
  if (![16, 17].includes(kind) || end !== 4094880) throw Error('Unexpected executable format.')
  const out = new Uint8Array(end)
  for (let j = 0; j < end;) {
    const flags = view.getUint8(i++)
    for (let bit = 7; bit >= 0 && j < end; bit--) {
      if (!(flags & (1 << bit))) {
        out[j++] = view.getUint8(i++)
        continue
      }
      const high = bytes[i] >>> 4
      let length = high + 1
      if (kind === 16) length = high + 3
      else if (high === 0) {
        length = (view.getUint16(i) >>> 4) + 17
        i++
      } else if (high === 1) {
        length = ((view.getUint32(i) >>> 12) & 65535) + 273
        i += 2
      }
      const distance = (view.getUint16(i) & 4095) + 1
      i += 2
      if (distance > j || length > end - j) throw Error('Invalid game executable.')
      while (length--) { out[j] = out[j - distance]; j++ }
    }
  }
  return out
}

export function controllerRange(dol) {
  const view = new DataView(dol.buffer)
  const address = 0x801b1810
  for (let i = 0; i < 18; i++) {
    const start = view.getUint32(72 + i * 4)
    const size = view.getUint32(144 + i * 4)
    if (start <= address && address + 448 <= start + size) {
      const from = view.getUint32(i * 4) + address - start
      return dol.slice(from, from + 448)
    }
  }
  throw Error('No controller section in this executable.')
}

export function locateController(heap, expected) {
  // Wii main memory is page-aligned in this build. Require all original bytes,
  // including the two call sites, helper storage, and four controller slots.
  const matches = []
  for (let base = 0; base + 0x1800000 <= heap.length; base += 0x1000) {
    const p = base + 0x1b1810
    if (heap[p] === expected[0] && expected.every((b, i) => heap[p + i] === b)) matches.push(p)
  }
  if (matches.length > 1) throw Error('Ambiguous Wii memory layout.')
  return matches[0]
}

export async function verifiedDol(app) {
  const dol = unpackExecutable(app)
  if (await rumbleDigest(dol) !== rumbleDol) throw Error('The executable does not match US v1.')
  return dol
}

export function connectPads(heap, address, padWrites, classicMode = false) {
  // Same write order as accelerator/rebuild-header.py. Install the implementation
  // before redirecting the two calls, using aligned word stores in shared Wasm memory.
  const words = new Uint32Array(heap.buffer)
  for (const [offset, bytes] of padWrites.slice().reverse()) {
    const instructions = new Uint32Array(Uint8Array.from(bytes).buffer)
    instructions.forEach((value, i) => Atomics.store(words, (address + offset) / 4 + i, value))
  }
  const slot = (address + 0x190) / 4
  const swap = v => (v >>> 24 | (v >>> 8 & 0xff00) | (v << 8 & 0xff0000) | v << 24) >>> 0
  const pads = [0, 0, 0, 0], edges = [0, 0, 0, 0]
  const writePads = masks => {
    for (let i = 0; i < 4; i++) Atomics.store(words, slot + i * 3, swap(masks[i]))
  }
  const samples = () => swap(Atomics.load(words, slot + 2))
  function input({ mask, seat = 0 }) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= 4 ||
        !Number.isInteger(mask) || mask < 0 || mask >= 8192) return
    edges[seat] |= mask & ~pads[seat]
    pads[seat] = mask
    if (classicMode) writePads(pads)
  }
  const counter = new Uint32Array(heap.buffer, address - 0x1b1810 + 0x4b9108, 4)
  const gameFrame = () => swap(Atomics.load(counter, 0))
  const gameDraws = () => swap(Atomics.load(counter, 3))
  return { input, pads, edges, samples, writePads, gameFrame, gameDraws }
}
