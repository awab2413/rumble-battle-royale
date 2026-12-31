// The selector in this release renders offscreen models (CPiiTex), not a
// sprite sheet. These readers cover the NW4R formats in the fighter archive.
import { check, view } from './resources.mjs'

export function brres(bytes) {
  check(bytes?.length >= 16, 'BRRES header')
  const d = view(bytes)
  const u32 = p => d.getUint32(p)
  const u16 = p => d.getUint16(p)
  const address = (p, field) => p + d.getInt32(p + field)
  const decoder = new TextDecoder()
  function string(p) {
    check(p >= 0 && p < bytes.length, 'resource string')
    const end = bytes.indexOf(0, p)
    check(end > p && end - p <= 256, 'resource name')
    return decoder.decode(bytes.subarray(p, end))
  }
  function dictionary(p) {
    check(Number.isInteger(p) && p >= 0 && p + 24 <= bytes.length, 'resource directory')
    const count = u32(p + 4)
    check(count <= 4096 && p + 24 + count * 16 <= bytes.length, 'resource directory')
    const entries = new Map()
    for (let i = 0; i < count; i++) {
      const key = string(address(p, 32 + i * 16))
      const value = address(p, 36 + i * 16)
      check(value > 0 && value < bytes.length && !entries.has(key), 'resource reference')
      entries.set(key, value)
    }
    return entries
  }
  check(u32(0) === 0x62726573 && u16(4) === 0xfeff && u32(8) <= bytes.length, 'BRRES')
  const root = u16(12)
  check(root + 8 < bytes.length && u32(root) === 0x726f6f74, 'BRRES root')
  const groups = dictionary(root + 8)
  return {
    bytes, d, u32, u16, address, string, dictionary,
    group(name, required = true) {
      const offset = groups.get(name + '(NW4R)')
      return offset === undefined && !required ? new Map() : dictionary(offset)
    },
  }
}

const rgba = (r, g, b, a = 255) => (Math.round(r) << 24 | Math.round(g) << 16 | Math.round(b) << 8 | a) >>> 0
const rgb565 = c => rgba((c >> 11) * 255 / 31, (c >> 5 & 63) * 255 / 63, (c & 31) * 255 / 31)
const ia8 = c => rgba(c & 255, c & 255, c & 255, c >> 8)
function rgb5a3(c) {
  return c & 0x8000
    ? rgba((c >> 10 & 31) * 255 / 31, (c >> 5 & 31) * 255 / 31, (c & 31) * 255 / 31)
    : rgba((c >> 8 & 15) * 17, (c >> 4 & 15) * 17, (c & 15) * 17, Math.round((c >> 12) * 255 / 7))
}

function palette(file, p) {
  const { u32, u16, address } = file
  check(p && u32(p) === 0x504c5430, 'PLT0 palette')
  const count = u16(p + 28), decode = [ia8, rgb565, rgb5a3][u32(p + 24)]
  const start = address(p, 16)
  check(count <= 256 && decode && start + 2 * count <= p + u32(p + 4), 'palette size')
  return Uint32Array.from({ length: count }, (_, i) => decode(u16(start + 2 * i)))
}

function blend(a, b, w) {
  const channel = shift => ((a >>> shift & 255) * w + (b >>> shift & 255) * (8 - w)) / 8
  return rgba(channel(24), channel(16), channel(8))
}

function unpack(file, p, pal) {
  const { u32, u16, bytes, address } = file
  check(p && u32(p) === 0x54455830, 'TEX0 texture')
  const width = u16(p + 28), height = u16(p + 30), fmt = u32(p + 32)
  check(width && height && width <= 512 && height <= 512 &&
    [1, 3, 6, 8, 9, 14].includes(fmt), 'texture dimensions or format')
  const tw = fmt === 3 || fmt === 6 ? 4 : 8, th = fmt === 8 || fmt === 14 ? 8 : 4
  const colors = fmt === 8 || fmt === 9 ? palette(file, pal) : null
  const pixels = new Uint32Array(width * height)
  let at = address(p, 16)
  const size = Math.ceil(width / tw) * Math.ceil(height / th) * (fmt === 6 ? 64 : 32)
  check(at >= p && at + size <= p + u32(p + 4) && at + size <= bytes.length, 'texture size')
  for (let y = 0; y < height; y += th) {
    for (let x = 0; x < width; x += tw) {
      if (fmt === 14) { // GX_CMPR, four 4x4 subblocks
        for (let block = 0; block < 4; block++, at += 8) {
          const first = u16(at), second = u16(at + 2), selectors = u32(at + 4)
          const a = rgb565(first), b = rgb565(second)
          const table = first > second ? [a, b, blend(a, b, 5), blend(a, b, 3)] : [a, b, blend(a, b, 4), 0]
          for (let n = 0; n < 16; n++) {
            const px = x + (block & 1) * 4 + n % 4, py = y + (block >> 1) * 4 + (n >> 2)
            if (px < width && py < height) pixels[py * width + px] = table[selectors >>> (30 - n * 2) & 3]
          }
        }
        continue
      }
      for (let n = 0; n < tw * th; n++) {
        const px = x + n % tw, py = y + Math.floor(n / tw)
        if (px >= width || py >= height) continue
        let color
        if (fmt === 8) color = colors[bytes[at + (n >> 1)] >> (n & 1 ? 0 : 4) & 15]
        else if (fmt === 9) color = colors[bytes[at + n]]
        else if (fmt === 1) color = rgba(bytes[at + n], bytes[at + n], bytes[at + n])
        else if (fmt === 3) color = ia8(u16(at + 2 * n))
        else {
          const j = at + 2 * n
          color = rgba(bytes[j + 1], bytes[j + 32], bytes[j + 33], bytes[j])
        }
        check(color !== undefined, 'palette index')
        pixels[py * width + px] = color
      }
      at += fmt === 6 ? 64 : 32
    }
  }
  return { width, height, pixels }
}

export function textureLibrary(bytes) {
  const file = brres(bytes)
  const textures = file.group('Textures'), palettes = file.group('Palettes', false)
  const loaded = new Map()
  return name => {
    if (!loaded.has(name)) loaded.set(name, unpack(file, textures.get(name), palettes.get(name)))
    return loaded.get(name)
  }
}
