import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { arenaPreviews } from '../arena-preview.mjs'

test('arena preview dimensions are even and bounded before reading game files', () => {
  for (const width of [0, 126, 129, 770, 320.5, NaN]) {
    assert.throws(() => arenaPreviews(null, width), /arena preview size/)
  }
})

const app = process.env.RUMBLE_WPSE_APP
test('US arena previews show the four terrains and the ring markings',
  { skip: !app && 'requires RUMBLE_WPSE_APP' }, () => {
    const previews = arenaPreviews(readFileSync(app))
    assert.deepEqual(Object.keys(previews), ['2', '4', '6', '8'])
    for (const [key, { width, height, pixels }] of Object.entries(previews)) {
      assert.deepEqual([width, height], [448, 224])
      assert.ok(pixels instanceof Uint8ClampedArray)
      assert.equal(pixels.length, width * height * 4)
      let r = 0, g = 0, b = 0, n = 0, white = 0, red = 0
      for (let i = 0; i < pixels.length; i += 4) {
        assert.equal(pixels[i + 3], 255)
        const x = (i >> 2) % width
        if (x < 32 || x >= width - 32) {
          r += pixels[i]
          g += pixels[i + 1]
          b += pixels[i + 2]
          n++
        } else if (x > width / 4 && x < width * 3 / 4) {
          if (pixels[i] > 200 && pixels[i + 1] > 200 && pixels[i + 2] > 200) white++
          if (pixels[i] > 130 && pixels[i + 1] < 100 && pixels[i + 2] < 100) red++
        }
      }
      assert.ok(white > 500 && red > 500)
      if (key === '2') assert.ok(b > g && g > r && b / n < 240) // water
      if (key === '8') assert.ok(r > g && g > b && b / n > 50) // sand
      if (key === '6') assert.ok(r > 2 * g && b / n < 30) // lava
      if (key === '4') assert.ok(b > g && g > r && b / n > 240) // sky
    }
  })
