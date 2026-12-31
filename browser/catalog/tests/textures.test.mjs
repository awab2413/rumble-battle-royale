import assert from 'node:assert/strict'
import test from 'node:test'
import { textureLibrary } from '../brres.mjs'

// A synthetic two-pixel texture and two-entry palette. Directory references
// are signed offsets relative to the start of their own NW4R dictionaries.
function library(format, palette = 1) {
  const data = Buffer.alloc(768)
  const u32 = (p, value) => data.writeUInt32BE(value, p)
  const u16 = (p, value) => data.writeUInt16BE(value, p)
  let nameAt = 576
  function directory(at, entries) {
    u32(at + 4, entries.length)
    entries.forEach(([name, offset], i) => {
      u32(at + 32 + i * 16, nameAt - at)
      u32(at + 36 + i * 16, offset - at)
      nameAt += data.write(name, nameAt) + 1
    })
  }
  data.write('bres', 0)
  u16(4, 0xfeff)
  u32(8, data.length)
  u16(12, 16)
  data.write('root', 16)
  directory(24, [['Textures(NW4R)', 128], ['Palettes(NW4R)', 192]])
  directory(128, [['ink', 320]])
  directory(192, [['ink', 448]])
  data.write('TEX0', 320)
  data.write('PLT0', 448)
  for (const p of [320, 448]) {
    u32(p + 4, 128)
    u32(p + 16, 64)
    u16(p + 28, 2)
  }
  u16(320 + 30, 1)
  u32(320 + 32, format)
  u32(448 + 24, palette)
  return {
    tile: data.subarray(384, 448),
    colors: data.subarray(512, 576),
    read: () => Array.from(textureLibrary(data)('ink').pixels),
  }
}

test('indexed GX tiles respect nibble order, palette layout and alpha', () => {
  const compact = library(8)
  compact.tile[0] = 0x10
  compact.colors.writeUInt32BE(0xf80007e0)
  assert.deepEqual(compact.read(), [0x00ff00ff, 0xff0000ff])
  compact.tile[0] = 0x02
  assert.throws(compact.read, /palette index/)

  const full = library(9, 2)
  full.tile.set([0, 1])
  full.colors.writeUInt32BE(0x0123801f)
  assert.deepEqual(full.read(), [0x11223300, 0x0000ffff])
  const gray = library(9, 0)
  gray.tile.set([1, 0])
  gray.colors.writeUInt32BE(0xaabbeeff)
  assert.deepEqual(gray.read(), [0xffffffee, 0xbbbbbbaa])
})

test('direct textures decode both intensity layouts and the two RGBA planes', () => {
  const intensity = library(1)
  intensity.tile.set([0x21, 0x42])
  assert.deepEqual(intensity.read(), [0x212121ff, 0x424242ff])
  const ia = library(3)
  ia.tile.set([0xaa, 0x11, 0xbb, 0x33])
  assert.deepEqual(ia.read(), [0x111111aa, 0x333333bb])
  const rgba = library(6)
  rgba.tile.set([0x44, 0x11, 0x88, 0x55])
  rgba.tile.set([0x22, 0x33, 0x66, 0x77], 32)
  assert.deepEqual(rgba.read(), [0x11223344, 0x55667788])
  assert.throws(library(7).read, /texture dimensions or format/)
})

test('compressed textures select opaque, mixed and transparent colors', () => {
  const { tile, read } = library(14)
  tile.writeUInt32BE(0x001ff800)
  tile[4] = 0b10110000
  assert.deepEqual(read(), [0x800080ff, 0])
  tile.writeUInt32BE(0xf800001f)
  tile[4] = 0b01100000
  assert.deepEqual(read(), [0x0000ffff, 0x9f0060ff])
})
