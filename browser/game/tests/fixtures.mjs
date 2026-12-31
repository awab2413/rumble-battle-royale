// Tiny in-memory U8 archives. Folders are objects and files are byte arrays.
export function u8(tree) {
  const nodes = [], names = []
  function visit(name, item, parent) {
    const index = nodes.length
    const node = { id: names.length, offset: parent }
    nodes.push(node)
    names.push(...Buffer.from(name), 0)
    if (item instanceof Uint8Array) {
      node.bytes = item
      node.length = item.length
    } else {
      node.id |= 1 << 24
      for (const [key, child] of Object.entries(item)) visit(key, child, index)
      node.length = nodes.length
    }
  }
  visit('', tree, 0)
  const align = n => (n + 31) & ~31
  const header = nodes.length * 12 + names.length
  let size = align(32 + header)
  for (const node of nodes) {
    if (!node.bytes) continue
    node.offset = size
    size += align(node.length)
  }
  const bytes = Buffer.alloc(size)
  const put = (at, ...values) => values.forEach((v, i) => bytes.writeUInt32BE(v, at + i * 4))
  put(0, 0x55aa382d, 32, header, align(32 + header))
  bytes.set(names, 32 + nodes.length * 12)
  nodes.forEach(({ id, offset, length, bytes: file }, i) => {
    put(32 + i * 12, id, offset, length)
    if (file) bytes.set(file, offset)
  })
  return bytes
}

function table(values, width, header) {
  const words = Math.ceil((header * 8 + values.length * width) / 32)
  const out = Buffer.alloc(words * 4)
  out.writeUIntLE(words - 1, 0, header)
  let bit = header * 8
  for (const value of values) {
    for (let i = width - 1; i >= 0; i--, bit++) {
      out[bit >> 3] |= ((value >> i) & 1) << (7 - (bit & 7))
    }
  }
  return out
}

// An eight-level binary tree with the 256 byte values as its ordered leaves
// lets any test input double as its own stream of literal Huffman codes.
const literals = Array.from({ length: 511 }, (_, i) =>
  i >= 255 ? i - 255 : (i >> 1) | (i >= 127 ? 0x180 : 0))

export function packed(stream, size = stream.length, tree = literals, distances = [0x18, 0, 1]) {
  const header = Buffer.alloc(4)
  header.writeUInt32LE(size * 256 + 0x40)
  return Buffer.concat([header, table(tree, 9, 2), table(distances, 5, 1), Buffer.from(stream)])
}

function bmg(lines) {
  const strings = lines.map(s => Buffer.from(s + '\0', 'utf16le').swap16())
  const info = 16 + 8 * lines.length
  const data = 32 + info + 8
  const result = Buffer.alloc(data + 8 + strings.reduce((sum, s) => sum + s.length, 0))
  result.write('MESGbmg1')
  result.write('INF1', 32)
  result.writeUInt32BE(info, 36)
  result.writeUInt16BE(lines.length, 40)
  result.writeUInt16BE(8, 42)
  result.write('MID1', data - 8)
  result.writeUInt32BE(8, data - 4)
  result.write('DAT1', data)
  result.writeUInt32BE(result.length - data, data + 4)
  let offset = 0
  for (const [i, string] of strings.entries()) {
    result.writeUInt32BE(offset, 48 + 8 * i)
    result.set(string, data + 8 + offset)
    offset += string.length
  }
  return result
}

export function game(edit = () => {}) {
  const names = bmg(['Blue\u0001', 'Soleil ♀', 'Café'])
  edit(names)
  const messages = u8({ 'pokemon.bmg': names, 'wazaname.bmg': bmg(['', 'Jump', 'High Five']) })
  const scripts = u8({ 'test.pkc': Buffer.from('sample') })
  return u8({ en_US: { 'msg.arc.cx': packed(messages) }, 'script.arc.cx': packed(scripts) })
}
