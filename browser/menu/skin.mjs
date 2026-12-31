// US layouts and fonts stay on the host. A guest sees a stream of their own
// controller's menu, just as they see a stream of the arena.
import { archive, lzh, bmg } from '../game/content.mjs'
import { texture } from '../bootstrap/art.mjs'

function bytesView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function check(ok) {
  if (!ok) throw Error('Unexpected menu resources in this WiiWare game.')
}

// Additional Wii TPL formats used by the selector, including indexed textures
// with a separate palette. The texture header does not always start at 20.
export function tile(bytes) {
  check(bytes?.length >= 32)
  const data = bytesView(bytes)
  check(data.getUint32(0) === 0x0020af30 && data.getUint32(4) === 1)
  const table = data.getUint32(8)
  const start = data.getUint32(table), palette = data.getUint32(table + 4)
  const height = data.getUint16(start), width = data.getUint16(start + 2)
  const format = data.getUint32(start + 4)
  if (start === 20 && [0, 6, 14].includes(format)) return texture(bytes)
  let from = data.getUint32(start + 8)
  check([1, 2, 3, 4, 5, 8, 9].includes(format) && width > 0 && height > 0 && width <= 640 && height <= 480)
  const pixels = new Uint8ClampedArray(4 * width * height)
  const wide = format < 3 || format >= 8
  const pitch = wide ? 8 : 4
  const paletteFormat = palette ? data.getUint32(palette + 4) : 0
  const tableStart = palette ? data.getUint32(palette + 8) : 0
  for (let y = 0; y < height; y += format === 8 ? 8 : 4) {
    for (let x = 0; x < width; x += pitch) {
      for (let index = 0; index < (format === 8 ? 64 : pitch * 4); index++) {
        const k = format === 8 ? index >> 1 : wide ? index : index * 2
        const tx = x + index % pitch, ty = y + Math.floor(index / pitch)
        if (tx >= width || ty >= height) continue
        let n = wide ? data.getUint8(from + k) : data.getUint16(from + k)
        let code = format
        if (format >= 8) {
          if (format === 8) n = n >>> (index & 1 ? 0 : 4) & 15
          check(palette && n < data.getUint16(palette))
          n = data.getUint16(tableStart + 2 * n)
          code = 3 + paletteFormat
        }
        let r, g, b, a = 255
        if (code === 1) r = g = b = a = n
        if (code === 2) { r = g = b = (n & 15) * 17; a = (n >> 4) * 17 }
        if (code === 3) { r = g = b = n & 255; a = n >>> 8 }
        if (code === 4 || code === 5) {
          if (code === 4 || n & 0x8000) {
            r = (n >> (code === 4 ? 11 : 10) & 31) * 255 / 31
            const max = code === 4 ? 63 : 31
            g = (n >> 5 & max) * 255 / max
            b = (n & 31) * 255 / 31
          } else {
            a = (n >> 12) * 255 / 7
            r = (n >> 8 & 15) * 17
            g = (n >> 4 & 15) * 17
            b = (n & 15) * 17
          }
        }
        const p = (ty * width + tx) * 4
        pixels[p] = r
        pixels[p + 1] = g
        pixels[p + 2] = b
        pixels[p + 3] = a
      }
      from += 32
    }
  }
  return { width, height, pixels }
}

function blocks(bytes) {
  const view = bytesView(bytes)
  const blocks = []
  for (let p = view.getUint16(12); p < bytes.length;) {
    const size = view.getUint32(p + 4)
    check(size >= 8 && p + size <= bytes.length)
    blocks.push({ name: String.fromCharCode(...bytes.subarray(p, p + 4)), from: p + 8 })
    p += size
  }
  return blocks
}

// NW4R RFNT. Pack only the glyphs needed by the English menu, preserving the
// left bearing, advance and original cell coverage instead of substituting a
// system font. The TGLP sheets in these two fonts use tiled GX_I4.
export function readFont(bytes) {
  const d = bytesView(bytes), parts = blocks(bytes)
  const sheet = parts.find(p => p.name === 'TGLP').from
  const cellWidth = bytes[sheet], cellHeight = bytes[sheet + 1]
  const pageSize = d.getUint32(sheet + 4), format = d.getUint16(sheet + 10)
  const cols = d.getUint16(sheet + 12), rows = d.getUint16(sheet + 14)
  const pageWidth = d.getUint16(sheet + 16), firstPage = d.getUint32(sheet + 20)
  const widths = parts.find(p => p.name === 'CWDH').from
  const max = d.getUint16(widths + 2)
  check(format === 0 && d.getUint16(widths) === 0 && cols && rows && cellWidth <= 48 && cellHeight <= 56)
  const mapped = new Map()
  for (const { name, from } of parts) {
    if (name !== 'CMAP') continue
    const start = d.getUint16(from), end = d.getUint16(from + 2), method = d.getUint16(from + 4)
    const p = from + 12
    if (method === 2) {
      for (let i = 0; i < d.getUint16(p); i++) mapped.set(d.getUint16(p + 2 + 4 * i), d.getUint16(p + 4 + 4 * i))
    } else for (let c = start; c <= end; c++) {
      mapped.set(c, method === 0 ? d.getUint16(p) + c - start : d.getUint16(p + 2 * (c - start)))
    }
  }
  const symbols = [...mapped].filter(([c, i]) => i <= max && (c < 256 || '♂♀…’–“.!”'.includes(String.fromCodePoint(c))))
  const width = 16 * (cellWidth + 2), height = Math.ceil(symbols.length / 16) * (cellHeight + 2)
  const pixels = new Uint8ClampedArray(width * height * 4), glyphs = {}
  symbols.forEach(([c, i], slot) => {
    const p = widths + 8 + i * 3
    const x = 1 + (slot % 16) * (cellWidth + 2), y = 1 + (slot >> 4) * (cellHeight + 2)
    const advance = d.getInt8(p + 2)
    glyphs[String.fromCodePoint(c)] = { x, y, left: d.getInt8(p), w: bytes[p + 1], advance }
    const page = firstPage + Math.floor(i / (cols * rows)) * pageSize
    const sx = 1 + (i % cols) * (cellWidth + 1), sy = 1 + (Math.floor(i / cols) % rows) * (cellHeight + 1)
    for (let dy = 0; dy < cellHeight; dy++) for (let dx = 0; dx < cellWidth; dx++) {
      const u = sx + dx, v = sy + dy
      const at = page + ((v >> 3) * (pageWidth >> 3) + (u >> 3)) * 32 + (v & 7) * 4 + ((u & 7) >> 1)
      const coverage = (bytes[at] >> (u & 1 ? 0 : 4) & 15) * 17
      const j = ((y + dy) * width + x + dx) * 4
      pixels[j] = pixels[j + 1] = pixels[j + 2] = 255
      pixels[j + 3] = coverage
    }
  })
  check(glyphs.A && glyphs['é'] && glyphs['2'])
  return { width, height, pixels, glyphs, cellWidth, cellHeight }
}

// Read the same type colors as CColorConst::LoadPalettes and CUIType::SetType.
function palettes(layout, types) {
  const tags = ['NORMAL', 'BATTLE', 'HIKOU', 'POISON', 'JIMEN', 'IWA', 'MUSHI', 'GHOST',
    'METAL', '', 'FIRE', 'WATER', 'KUSA', 'ELECTRIC', 'SP', 'KOORI', 'DRAGON', 'AKU']
  const colors = {}
  for (const { name, from } of blocks(layout)) {
    if (name !== 'pic1') continue
    const pane = String.fromCharCode(...layout.subarray(from + 4, from + 20)).split('\0')[0]
    const i = tags.indexOf(pane.slice(5))
    if (i < 0 || !pane.startsWith('TYPE_')) continue
    colors[types[i]] = '#' + [...layout.subarray(from + 68, from + 71)].map(c => c.toString(16).padStart(2, '0')).join('')
  }
  return colors
}

export function readSkin(source) {
  const files = archive(source)
  const open = name => archive(lzh(files.get(name + '.arc.cx')))
  const title = open('title2d'), game = open('game2d'), fonts = open('font'), us = open('en_US/game2d')
  const tiles = {}
  function load(arc, names) {
    for (const name of names.split(' ')) tiles[name] = tile(arc.get('arc/timg/' + name + '.tpl'))
  }
  load(title, 'back button button_hover button_back button_back_hover icon_back ato_gear')
  load(game, 'menu_arrow frame_piispec frame_piisel_p0 star btn_wiiremote_1 btn_wiiremote_2 type_kage gauge_green gauge_red scroll_up')
  load(game, 'neji_a neji_b neji_s neji_ex Pii_kage pokemark')
  for (const frame of ['list', 'help', 'title', 'win']) {
    for (const part of ['T', 'R', 'B', 'L', 'LT', 'LB', 'RT', 'RB', 'C']) {
      const name = 'frame_' + frame + '_' + part
      if (game.has('arc/timg/' + name + '.tpl')) load(game, name)
    }
  }
  for (let i = 1; i <= 4; i++) {
    load(us, 'gauge_p' + i)
    load(game, 'frame_title_bk_' + i + 'p')
  }
  const types = bmg(open('en_US/msg').get('pokemon_type.bmg'))
  const colors = palettes(game.get('arc/blyt/colorconst.brlyt'), types)
  const font = key => readFont(fonts.get('fot_' + key + '.brfnt'))
  return { tiles, colors, fonts: { title: font('wanpaku_b'), text: font('newrodin_pro_eb'), copy: font('rocknroll_std') } }
}
