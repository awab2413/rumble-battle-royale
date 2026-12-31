// Read the local WPSE01 archives in memory. The file names are lookup keys,
// never paths on disk. Formats also used by src/assets.py and src/arc.py.
function requireFormat(ok) {
  if (!ok) throw Error('Unexpected US WiiWare game content.')
}

const dataView = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const text = new TextDecoder('utf-8', { fatal: true })
export function archive(bytes) {
  const d = dataView(bytes)
  requireFormat(d.getUint32(0) === 0x55aa382d)
  const root = d.getUint32(4), count = d.getUint32(root + 8)
  const strings = root + count * 12
  requireFormat(count > 0 && count < 50000 && strings < bytes.length)
  const stack = [], files = new Map()
  for (let i = 1; i < count; i++) {
    while (stack.length && stack.at(-1).end <= i) stack.pop()
    const entry = root + i * 12, id = d.getUint32(entry)
    const offset = d.getUint32(entry + 4), length = d.getUint32(entry + 8)
    const start = strings + (id & 0xffffff), end = bytes.indexOf(0, start)
    requireFormat(end > start)
    const name = text.decode(bytes.subarray(start, end))
    requireFormat(!name.includes('/') && name !== '..' && name !== '.')
    if (id >>> 24) stack.push({ name, end: length })
    else {
      const path = [...stack.map(dir => dir.name), name].join('/')
      requireFormat(offset + length <= bytes.length && !files.has(path))
      files.set(path, bytes.subarray(offset, offset + length))
    }
  }
  return files
}

export function lzh(bytes, limit = 4 * 1024 * 1024) {
  const d = dataView(bytes)
  const size = d.getUint32(0, true) >>> 8
  requireFormat(bytes[0] === 0x40 && size > 0 && size <= limit)
  let bit = 32
  function take(width) {
    let v = 0
    for (let i = 0; i < width; i++, bit++) {
      v = (v << 1) | ((d.getUint8(bit >> 3) >> (7 - (bit & 7))) & 1)
    }
    return v
  }
  function table(header, width) {
    const at = bit >> 3
    const words = header === 1 ? d.getUint8(at) : d.getUint16(at, true)
    const end = bit + (words + 1) * 32
    requireFormat(end <= bytes.length * 8)
    bit += header * 8
    const nodes = [0]
    while (bit + width <= end) nodes.push(take(width))
    bit = end
    return nodes
  }
  const literals = table(2, 9), distances = table(1, 5)
  function symbol(tree, mask) {
    let index = 1
    for (;;) {
      const b = take(1), node = tree[index]
      index = 2 * ((index >> 1) + (node & (mask / 2 - 1)) + 1) + b
      requireFormat(index < tree.length)
      if (node & (mask >> b)) return tree[index]
    }
  }
  const out = new Uint8Array(size)
  for (let i = 0; i < size;) {
    const v = symbol(literals, 256)
    if (v < 256) { out[i++] = v; continue }
    const w = symbol(distances, 16)
    requireFormat(w <= 24)
    const back = w === 0 ? 1 : 1 + (1 << (w - 1)) + take(w - 1)
    const end = i + v - 253
    requireFormat(back <= i && end <= size)
    while (i < end) { out[i] = out[i - back]; i++ }
  }
  return out
}

export function bmg(bytes, maxBytes = 80) {
  const d = dataView(bytes)
  const count = d.getUint16(40), stride = d.getUint16(42)
  requireFormat(text.decode(bytes.subarray(0, 8)) === 'MESGbmg1' && stride === 8)
  let start = 32
  while (d.getUint32(start) !== 0x44415431) {
    const size = d.getUint32(start + 4)
    requireFormat(size >= 8)
    start += size
  }
  const decoder = new TextDecoder('utf-16be')
  return Array.from({ length: count }, (_, i) => {
    const from = start + 8 + d.getUint32(48 + i * stride)
    requireFormat(from < bytes.length)
    return decoder.decode(bytes.subarray(from, from + maxBytes)).split('\0')[0]
      .replace(/\n/g, ' ').replace(/\ue100/g, 'coins').replace(/[\p{C}]/gu, '')
  })
}

export function readContent(bytes) {
  const files = archive(bytes)
  const scripts = lzh(files.get('script.arc.cx'))
  const messages = archive(lzh(files.get('en_US/msg.arc.cx')))
  const names = ['?', ...bmg(messages.get('pokemon.bmg'))]
  const moves = bmg(messages.get('wazaname.bmg'))
  return { names, moves, scripts, files: archive(scripts) }
}

// Wasm Dolphin's locked L1 and MEM1 padding put MEM2 0x2060000 bytes
// after MEM1 in this pinned WebAssembly build. Verify the entire original
// archive before a single script edit, including directory and string tables.
export function memoryViews(heap, base) {
  const start = base + 0x2060000
  requireFormat(base > 0 && start + 0x4000000 <= heap.length)
  return { mem1: heap.subarray(base, base + 0x1800000), mem2: heap.subarray(start, start + 0x4000000) }
}

export function patchScripts(mem2, content, edits) {
  const { scripts, files } = content
  const offset = 0x1b27d80 // constant on fresh WPSE01 boots
  requireFormat(scripts.length % 4 === 0 && scripts.length <= mem2.byteLength - offset)
  const words = new Uint32Array(mem2.buffer, mem2.byteOffset + offset, scripts.length / 4)
  const expected = new Uint32Array(scripts.buffer, scripts.byteOffset, words.length)
  if (words[0] !== expected[0] || words.at(-3) !== expected.at(-3)) return null
  for (let i = 0; i < words.length; i++) if (words[i] !== expected[i]) return null
  const targets = {}, writes = []
  for (const [name, changes] of Object.entries(edits)) {
    const file = files.get(name + '.pkc')
    requireFormat(file && dataView(file).getUint32(0) === 0x706b1a20)
    const p = offset + file.byteOffset - scripts.byteOffset
    targets[name] = 0x90000000 + p
    for (const [from, bytes] of changes) {
      requireFormat(from >= 32 && from + bytes.length <= file.length)
      writes.push([p + from, bytes])
    }
  }
  for (const [at, bytes] of writes) mem2.set(bytes, at)
  return targets
}
