import assert from 'node:assert/strict'
import test from 'node:test'
import { pose, sample } from '../motion.mjs'

test('motion curves interpolate each key using its own frame slope', () => {
  const keys = Float32Array.of(2, 3, 1, 6, 7, -1, 8, 3, 0)
  assert.equal(sample(27, 4), 27)
  assert.equal(sample(keys, 0), 3)
  assert.equal(sample(keys, 2), 3)
  assert.equal(sample(keys, 4), 6)
  assert.equal(sample(keys, 6), 7)
  assert.equal(sample(keys, 8), 3)
  assert.equal(sample(keys, 9), 3)
})

test('a stretch keeps a surface normal perpendicular to its transformed tangent', () => {
  const bones = [{ id: 0, parent: -1, scale: [1, 1, 1], rotation: [0, 0, 0],
    translation: [0, 0, 0], inverse: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
    track: { scale: [2, 0.5, 1] } }]
  const parts = [{ vertices: Float32Array.of(1, 1, 0, -1, 1, 0, 0, 0), skin: [0] }]
  const [{ vertices }] = pose({ parts, motion: { bones, mixes: [], nonUniform: true } }, 0)
  assert.deepEqual(Array.from(vertices), [2, 0.5, 0, -0.5, 2, 0, 0, 0])
})

test('root motion, local pivots and weighted joints transform the pose without changing bind data', () => {
  const unit = [1, 1, 1], zero = [0, 0, 0]
  const translate = x => [1, 0, 0, x, 0, 1, 0, 0, 0, 0, 1, 0]
  const bones = [
    { id: 2, parent: -1, scale: unit, rotation: zero, translation: zero, inverse: translate(0),
      track: { translation: [0, 3, 0] } },
    { id: 0, parent: 2, scale: unit, rotation: zero, translation: [1, 0, 0], inverse: translate(-1),
      track: { rotation: [0, 0, Float32Array.of(0, 0, 0, 10, 90, 0)] } },
  ]
  const mixes = [{ id: 1, weights: [{ bone: 0, weight: 0.25 }, { bone: 2, weight: 0.75 }] }]
  const point = [2, 0, 0, 1, 0, 0, 0.5, 0.5]
  const vertices = Float32Array.from([...point, ...point, ...point])
  const parts = [{ vertices, skin: Uint8Array.of(0, 1, 2) }]
  const m = { parts, motion: { bones, mixes } }
  const actual = Array.from(pose(m, 10)[0].vertices, v => Math.abs(v) < 1e-6 ? 0 : v)
  assert.deepEqual(actual, [
    1, 4, 0, 0, 1, 0, 0.5, 0.5,
    1.75, 3.25, 0, 0.75, 0.25, 0, 0.5, 0.5,
    2, 3, 0, 1, 0, 0, 0.5, 0.5,
  ])
  assert.deepEqual(Array.from(vertices), [...point, ...point, ...point])
})
