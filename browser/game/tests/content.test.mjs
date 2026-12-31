import assert from 'node:assert/strict'
import test from 'node:test'
import { archive, lzh, memoryViews, readContent } from '../content.mjs'
import { game, packed, u8 } from './fixtures.mjs'

const invalid = /Unexpected US WiiWare game content/

test('U8 keeps folder boundaries and returns views into the supplied slice', () => {
  const data = u8({
    nested: { deep: { item: Buffer.from('abc') }, item: Buffer.from('two') },
    item: Buffer.from('one'),
  })
  const slice = Buffer.concat([Buffer.alloc(5), data, Buffer.alloc(8)]).subarray(5, 5 + data.length)
  const files = archive(slice)
  assert.deepEqual([...files.keys()], ['nested/deep/item', 'nested/item', 'item'])
  assert.deepEqual([...files.values()].map(b => b.toString()), ['abc', 'two', 'one'])
  assert.equal(files.get('nested/item').buffer, slice.buffer)
})

test('U8 rejects invalid magic, unsafe and duplicate paths, and out-of-range file data', () => {
  for (const name of ['.', '..', '/abs', 'a/b', '']) {
    assert.throws(() => archive(u8({ [name]: Buffer.alloc(2) })), invalid)
  }
  const data = () => u8({ a: Buffer.from([1]), b: Buffer.from([2]) })
  const duplicate = data()
  duplicate.writeUInt32BE(duplicate.readUInt32BE(44), 56)
  assert.throws(() => archive(duplicate), invalid)
  for (const [offset, value] of [[0, 0], [40, 0], [40, 50000], [48, 0xffffffff], [52, 0xffffffff]]) {
    const bad = data()
    bad.writeUInt32BE(value, offset)
    assert.throws(() => archive(bad), invalid)
  }
})

test('LZH decodes both literal bytes and overlapping copies at different distances', () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i)
  assert.deepEqual(lzh(packed(bytes)), bytes)
  // 0=A, 1=copy four bytes from one byte back.
  assert.equal(Buffer.from(lzh(packed([0b01000000], 5, [0x180, 65, 257]))).toString(), 'AAAAA')
  // 00=A, 01=B, 1=copy four. Distance symbol 1 + one zero bit selects distance three.
  const packet = packed([0b00010011, 0], 7, [0x80, 0x180, 257, 65, 66], [0x18, 0, 2])
  assert.equal(Buffer.from(lzh(packet)).toString(), 'ABAABAA')
})

test('LZH refuses malformed headers, truncation and invalid references', () => {
  const badMagic = packed([42])
  badMagic[0] = 0x10
  const tree = [0x180, 65, 257]
  for (const bytes of [
    badMagic, packed([], 0), packed([], 4 * 1024 * 1024 + 1),
    packed([42]).subarray(0, 8), packed([0], 1, [0x1ff, 1, 2]),
    packed([0b10000000], 4, tree), // no previous output
    packed([0b01000000], 4, tree), // would overrun declared output size
    packed([0b01000000], 5, tree, [0x18, 25, 0]),
  ]) assert.throws(() => lzh(bytes), invalid)
  assert.throws(() => lzh(packed([1, 2]).subarray(0, -1)))
})

test('game content keeps one-based species and zero-based moves across BMG sections', () => {
  const { files, names, moves, scripts } = readContent(game())
  assert.deepEqual(names, ['?', 'Blue', 'Soleil ♀', 'Café'])
  assert.deepEqual(moves, ['', 'Jump', 'High Five'])
  assert.equal(files.get('test.pkc').buffer, scripts.buffer)
  assert.equal(Buffer.from(files.get('test.pkc')).toString(), 'sample')
})

test('BMG rejects invalid stride, section length, string offset and magic', () => {
  for (const edit of [
    b => b.writeUInt16BE(4, 42),
    b => b.writeUInt32BE(0, 36),
    b => b.writeUInt32BE(0xffffffff, 48),
    b => b.write('BAD!', 0),
  ]) assert.throws(() => readContent(game(edit)), invalid)
})

test('MEM1 and MEM2 views keep the shared heap offset and leave Wii padding untouched', () => {
  const base = 2048
  const heap = new Uint8Array(new SharedArrayBuffer(8 + base + 0x6060000), 8)
  const { mem1, mem2 } = memoryViews(heap, base)
  assert.equal(mem1.length, 24 << 20)
  assert.equal(mem2.length, 64 << 20)
  mem1[0] = 1
  mem2[0] = 2
  mem2[mem2.length - 1] = 3
  assert.equal(heap[base], 1)
  assert.equal(heap[base + 0x1800000], 0)
  assert.equal(heap[base + 0x2060000], 2)
  assert.equal(heap.at(-1), 3)
  assert.throws(() => memoryViews(heap, 0), invalid)
  assert.throws(() => memoryViews(heap.subarray(0, -1), base), invalid)
})
