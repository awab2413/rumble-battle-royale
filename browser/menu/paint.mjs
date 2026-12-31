// Draw in the game's 640 × 480 coordinates. The UI layout uses a narrower
// horizontal scale than the original bitmap fonts and Wii Remote graphics.
const white = '#fff'
export const gold = '#ffec47'

function canvas(width, height) {
  const result = document.createElement('canvas')
  result.width = width
  result.height = height
  return result
}

export function image({ pixels, width, height }) {
  const result = canvas(width, height)
  result.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0)
  return result
}

function tint(source, color) {
  const result = canvas(source.width, source.height), ctx = result.getContext('2d')
  ctx.drawImage(source, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, result.width, result.height)
  return result
}

export function loadGraphics({ skin, art, atlas }) {
  const tiles = {}
  for (const [name, layer] of Object.entries({ ...skin.tiles, ...art })) tiles[name] = image(layer)
  const logo = tiles.logo_fore.getContext('2d')
  logo.globalCompositeOperation = 'destination-in'
  logo.drawImage(tiles.logo_mask, 0, 0)
  tiles.grey = tint(tiles.star, '#777')
  tiles.gold = tint(tiles.star, '#ffe700')
  tiles.shadow = tint(tiles.Pii_kage, '#000')
  tiles.cursor = tint(tiles.menu_arrow, gold)
  tiles.blackArrow = tint(tiles.menu_arrow, '#000')
  const fonts = {}
  for (const [name, layer] of Object.entries(skin.fonts)) {
    const sheet = image(layer)
    const colors = new Map([[white, sheet]])
    const { cellWidth, cellHeight, glyphs } = layer
    fonts[name] = {
      cellWidth, cellHeight, glyphs,
      sheet(color) {
        if (!colors.has(color)) colors.set(color, tint(sheet, color))
        return colors.get(color)
      },
    }
  }
  return { tiles, fonts, colors: skin.colors, toys: image(atlas), columns: atlas.columns, size: atlas.size }
}

function glyphsFor(font, text) {
  return [...String(text)].map(c => font.glyphs[c] ?? font.glyphs['?'])
}

export class Painter {
  constructor(target, graphics, { alpha = false, height = 480 } = {}) {
    this.c = target.getContext('2d', { alpha })
    this.c.setTransform(target.width / 640, 0, 0, target.height / height, 0, 0)
    this.g = graphics
    this.wide = false
  }
  tile(key, x, y, w, h) {
    const tile = this.g.tiles[key]
    // Let the metal and window art span the wider canvas. Keep the Wii
    // button faces, player badges, stars and arena previews in proportion.
    if (this.wide && w && /^(gauge_p|btn_wiiremote|stage_|star|gold|menu_arrow|cursor|blackArrow|shadow|neji_)/.test(key)) {
      x += w / 8
      w *= .75
    }
    this.c.drawImage(tile, x, y, w ?? tile.width, h ?? tile.height)
  }
  rect(x, y, w, h, color) {
    this.c.fillStyle = color
    this.c.fillRect(x, y, w, h)
  }
  // The three typefaces come from the title, menu and selector layouts.
  text(text, x, y, size, { font = 'text', color = white, align = 'center', max = Infinity,
    aspect = font === 'title' ? .62 : .63, spacing = 0, shadow = color !== '#000' } = {}) {
    const f = this.g.fonts[font]
    const letters = glyphsFor(f, text)
    if (!letters.length) return
    const width = letters.reduce((sum, glyph) => sum + glyph.advance, 0) + spacing * (letters.length - 1)
    const sx = Math.min(size * aspect * (this.wide ? .86 : 1) / f.cellWidth, max / width)
    const start = x - width * sx * (align === 'center' ? .5 : align === 'right' ? 1 : 0)
    const line = (sheet, dx, dy) => {
      let at = start + dx
      for (const glyph of letters) {
        const { x: u, y: v, w, left, advance } = glyph
        if (w) this.c.drawImage(sheet, u, v, w, f.cellHeight,
          at + left * sx, y - size * .5 + dy, w * sx, size)
        at += (advance + spacing) * sx
      }
    }
    if (shadow) line(f.sheet('#000'), size * .052, size * .066)
    line(f.sheet(color), 0, 0)
  }
  heading(text, x, y, size = 26, max = 220) {
    this.text(text, x, y, size, { font: 'title', max })
  }
  frame(kind, x, y, w, h) {
    const f = 'frame_' + kind + '_'
    const l = this.g.tiles[f + 'LT'].width
    const b = this.g.tiles[f + 'LB'].height
    const t = this.g.tiles[f + 'LT'].height
    const c = this.g.tiles[f + 'C']
    if (c) this.tile(f + 'C', x + l, y + t, w - l * 2, h - t - b)
    else {
      const g = this.c.createLinearGradient(0, y, 0, y + h)
      g.addColorStop(0, '#080b1ceb')
      g.addColorStop(.7, '#16256dec')
      g.addColorStop(1, '#3659ccee')
      this.rect(x + l / 2, y + t / 2, w - l, h - (t + b) / 2, g)
    }
    this.tile(f + 'T', x + l, y, w - 2 * l, t)
    this.tile(f + 'B', x + l, y + h - b, w - 2 * l, b)
    this.tile(f + 'L', x, y + t, l, h - t - b)
    this.tile(f + 'R', x + w - l, y + t, l, h - t - b)
    this.tile(f + 'LT', x, y)
    this.tile(f + 'RT', x + w - l, y)
    this.tile(f + 'LB', x, y + h - b)
    this.tile(f + 'RB', x + w - l, y + h - b)
  }
  background() {
    this.tile('back', -10, -10, 660, 500)
    const g = this.c.createLinearGradient(0, 90, 0, 480)
    g.addColorStop(0, '#0000')
    g.addColorStop(.55, '#0005')
    g.addColorStop(1, '#000')
    this.rect(0, 0, 640, 480, g)
  }
  panel(title, x = 83, w = 474) {
    this.tile('title_back', x, 16, w, 448)
    this.heading(title, 320, 58, 26, .39 * w)
  }
  logo(x, y, width, height) {
    this.tile('logo_fore', x - width / 2, y - height / 2, width, height)
  }
  arrow(x, y, left = false, size = 16, highlight = false) {
    this.c.save()
    this.c.translate(x, y)
    if (left) this.c.scale(-1, 1)
    this.tile(highlight === 'dark' ? 'blackArrow' : highlight ? 'cursor' : 'menu_arrow', -size / 2, -size / 2, size, size)
    this.c.restore()
  }
  button(text, x, y, width = 190, height = 36, active = false, disabled = false) {
    const amount = active ? 1.047 : 1
    const w = width * amount, h = height * amount
    this.c.save()
    if (disabled) this.c.globalAlpha *= .5
    this.tile(active ? 'button_hover' : 'button', x - w / 2, y - h / 2, w, h)
    this.text(text, x, y + 1, h * .746, { font: 'title', color: '#000', max: w - 15 })
    this.c.restore()
  }
  back(x, y, active, size = 40) {
    const h = size * (active ? 1.047 : 1), w = h * 1.59
    this.tile(active ? 'button_back_hover' : 'button_back', x - w / 2, y - h / 2, w, h)
    this.tile('icon_back', x - h * .28, y - h * .31, h * .48, h * .71)
  }
  selected(x, y, w, h) {
    const g = this.c.createLinearGradient(0, y, 0, y + h)
    g.addColorStop(0, '#5ae6ff')
    g.addColorStop(.08, '#009ed0')
    g.addColorStop(.88, '#006479')
    g.addColorStop(1, '#19dafb')
    this.rect(x, y, w, h, g)
  }
  stars(n, x, y, size = 10, sameType = false) {
    for (let i = 0; i < n; i++) this.tile(sameType ? 'gold' : 'star', x + i * size, y - size / 2, size, size)
  }
  type(name, x, y, w = 57, h = 16) {
    this.rect(x, y - h / 2, w, h, this.g.colors[name] || '#999')
    this.tile('type_kage', x, y - h / 2, w, h)
    this.text(name, x + w / 2, y, h * 1.09, { max: w - 3, aspect: .62, color: '#000' })
  }
  seat(i, x, y, size = 29) { this.tile('gauge_p' + (i + 1), x - size / 2, y - size / 2, size, size) }
  toy(fighter, x, y, size, preview = null, row = 0, span = 1, room = 1) {
    if (!fighter) return
    const { toys, columns, size: s } = this.g, n = fighter.icon
    this.c.save()
    this.c.globalAlpha *= .6
    this.tile('shadow', x - size * .36, y + size * .32, size * .72, size * .18)
    this.c.restore()
    // Let wide wings extend past the shadow. Keep the feet in place
    // when the available slot is narrower than the model.
    const fit = Math.min(span, room)
    y += size * .40 * (1 - fit / span)
    size *= fit
    const width = this.wide ? size * .75 : size
    if (preview) this.c.drawImage(preview, 0, row * preview.width, preview.width, preview.width,
      x - width / 2, y - size / 2, width, size)
    else this.c.drawImage(toys, n % columns * s, Math.floor(n / columns) * s, s, s,
      x - width / 2, y - size / 2, width, size)
  }
}
