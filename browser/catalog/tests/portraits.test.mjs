import assert from 'node:assert/strict'
import test from 'node:test'
import { brres } from '../brres.mjs'
import { portrait } from '../portraits.mjs'

function triangle(rgba, z = 0, back = false) {
  const vertices = new Float32Array([
    -1, 1, z, 0, 0, 1, 0.5, 0.5,
    1, 1, z, 0, 0, 1, 0.5, 0.5,
    0, -1, z, 0, 0, 1, 0.5, 0.5,
  ])
  const indices = Uint16Array.from(back ? [0, 2, 1] : [0, 1, 2])
  const image = { width: 1, height: 1, pixels: Uint32Array.of(rgba) }
  return { vertices, indices, image, wrapS: 0, wrapT: 0, lit: false }
}

const model = (...parts) => ({ parts, camera: { angle: 0 } })
const center = ({ width, pixels }) => {
  const offset = 4 * (width + 1) * (width >> 1)
  return Array.from(pixels.subarray(offset, offset + 4))
}

test('a textured face has transparent padding and antialiased edges', () => {
  const tile = portrait(model(triangle(0xfe1100ff)), 32)
  assert.equal(tile.width, 32)
  assert.equal(tile.height, 32)
  assert.deepEqual(center(tile), [254, 17, 0, 255])
  assert.equal(tile.pixels[3], 0)
  assert.equal(tile.pixels.at(-1), 0)
  assert.ok(tile.pixels.some((v, i) => i % 4 === 3 && v > 0 && v < 255))
})

test('depth, alpha cutouts and backface culling keep the intended surface visible', () => {
  const front = triangle(0x331199ff, 1)
  const far = triangle(0xff0000ff, -1)
  const hole = triangle(0x22222200, 2)
  const back = triangle(0xffffffcc, 3, true)
  for (const parts of [[far, front, hole, back], [back, hole, front, far]]) {
    assert.deepEqual(center(portrait(model(...parts))), [51, 17, 153, 255])
  }
  assert.deepEqual(center(portrait(model(front), 32, 180)), [0, 0, 0, 0])
})

test('translucent materials preserve the surface below and cutouts respect their threshold', () => {
  const blue = triangle(0x0000ffff)
  const red = triangle(0xff000080, 1)
  const blended = { ...red, blend: true }
  assert.deepEqual(center(portrait(model(blue, blended))), [128, 0, 127, 255])
  assert.deepEqual(center(portrait(model(blended))), [255, 0, 0, 128])
  assert.deepEqual(center(portrait(model(blue, { ...red, cutoff: 129 }))), [0, 0, 255, 255])
  assert.deepEqual(center(portrait(model(blue, { ...red, cutoff: 128 }))), [255, 0, 0, 255])
})

test('texture coordinates clamp, repeat and mirror at tile boundaries', () => {
  const part = triangle(0)
  part.image = { width: 2, height: 1, pixels: Uint32Array.of(0x112233ff, 0xffee44ff) }
  const sample = (s, wrapS) => {
    for (let i = 6; i < part.vertices.length; i += 8) part.vertices[i] = s
    return center(portrait(model({ ...part, wrapS }), 32))[0]
  }
  assert.equal(sample(1.25, 0), 255)
  assert.equal(sample(1.25, 1), 17)
  assert.equal(sample(1.25, 2), 255)
  assert.equal(sample(-0.25, 0), 17)
  assert.equal(sample(-0.25, 1), 255)
  assert.equal(sample(-0.25, 2), 17)
  assert.equal(sample(0.5, 0), 136)
})

test('turning previews use one scale across angles and retain earlier pixels', () => {
  const wings = triangle(0x449922ff)
  wings.vertices[0] = -3
  wings.vertices[8] = 3
  const toy = model(wings)
  const visibleRows = tile => {
    const rows = new Set()
    for (let i = 3; i < tile.pixels.length; i += 4) {
      if (tile.pixels[i]) rows.add(Math.floor(i / (tile.width * 4)))
    }
    return rows.size
  }
  const face = portrait(toy, 96, 0), kept = face.pixels.slice()
  const turned = portrait(toy, 96, 60)
  assert.deepEqual(face.pixels, kept)
  assert.notDeepEqual(face.pixels, turned.pixels)
  assert.ok(Math.abs(visibleRows(face) - visibleRows(turned)) <= 1)
  assert.throws(() => portrait(toy, 96, NaN), /angle/)
})

test('unsupported sizes and malformed resource headers fail before drawing', () => {
  for (const size of [0, -1, 1.5, NaN, 513]) {
    assert.throws(() => portrait(model(), size), /dimensions/)
  }
  assert.throws(() => brres(new Uint8Array(1)), /BRRES/)
  assert.throws(() => brres(new Uint8Array(32)), /BRRES/)
})
