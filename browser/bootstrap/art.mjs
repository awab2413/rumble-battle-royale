// Decode only the local US title textures used by the native selector.
// Keep GX tile layouts and transparent pixels in sync with src/assets.py.
import { archive, lzh } from '../game/content.mjs'

const gray = [0, 15, 37, 50, 67, 84, 102, 120, 137, 153, 170, 187, 204, 222, 238, 255]
const rgb565 = n => [(n >>> 11) * 255 / 31, (n >>> 5 & 63) * 255 / 63, (n & 31) * 255 / 31]

export function texture(data) {
  if (!data || data.length < 32) throw Error('Missing US title texture.')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const height = view.getUint16(20), width = view.getUint16(22)
  const format = view.getUint32(24), tile = format === 6 ? 4 : 8
  let offset = view.getUint32(28)
  const size = Math.ceil(width / tile) * Math.ceil(height / tile) * (format === 6 ? 64 : 32)
  if (view.getUint32(0) !== 0x0020af30 || ![0, 6, 14].includes(format) ||
      !width || !height || width > 640 || height > 480 || offset < 32 || offset + size > data.length) {
    throw Error('Unexpected US title texture format.')
  }
  const pixels = new Uint8ClampedArray(width * height * 4)
  function put(x, y, r, g, b, a) {
    if (!a || x >= width || y >= height) return
    const p = 4 * (y * width + x)
    // Uint8ClampedArray uses round-to-even on ties, like Python round().
    pixels[p] = r
    pixels[p + 1] = g
    pixels[p + 2] = b
    pixels[p + 3] = a
  }
  for (let y = 0; y < height; y += tile) {
    for (let x = 0; x < width; x += tile) {
      if (format === 6) { // GX_RGBA8, separate alpha/red and green/blue planes
        for (let n = 0; n < 16; n++) {
          const j = offset + n * 2
          put(x + n % 4, y + (n >> 2), data[j + 1], data[j + 32], data[j + 33], data[j])
        }
        offset += 64
      } else if (format === 0) { // GX_I4, two intensities per byte
        for (let n = 0; n < 64; n++) {
          const v = data[offset + (n >> 1)] >>> (n & 1 ? 0 : 4) & 15
          put(x + n % 8, y + (n >> 3), gray[v], gray[v], gray[v], v * 17)
        }
        offset += 32
      } else { // GX_CMPR, four 4×4 blocks per 8×8 tile
        for (let block = 0; block < 4; block++) {
          const first = view.getUint16(offset), second = view.getUint16(offset + 2)
          const bits = view.getUint32(offset + 4)
          offset += 8
          const a = rgb565(first), b = rgb565(second)
          const blend = w => a.map((v, i) => (v * w + b[i] * (8 - w)) / 8)
          const colors = first > second ? [a, b, blend(5), blend(3)] : [a, b, blend(4)]
          for (let n = 0; n < 16; n++) {
            const color = colors[bits >>> (30 - 2 * n) & 3]
            if (color) put(x + block % 2 * 4 + n % 4, y + (block >> 1) * 4 + (n >> 2),
              color[0], color[1], color[2], 255)
          }
        }
      }
    }
  }
  return { width, height, pixels }
}

export function readArt(source) {
  const files = archive(source)
  const open = name => {
    const bytes = files.get(name)
    if (!bytes) throw Error('Missing US title archive.')
    return archive(lzh(bytes))
  }
  const global = open('title2d.arc.cx'), us = open('en_US/title2d.arc.cx')
  return {
    title_back: texture(global.get('arc/timg/title_back.tpl')),
    logo_mask: texture(us.get('arc/timg/logo_mask.tpl')),
    logo_fore: texture(us.get('arc/timg/logo_fore.tpl')),
  }
}
