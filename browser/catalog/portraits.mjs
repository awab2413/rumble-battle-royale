import { openModels } from './mesh.mjs'
import { check } from './resources.mjs'
import { pose } from './motion.mjs'

function texel(index, size, wrap) {
  if (index >= 0 && index < size) return index
  // The fighter textures use power-of-two dimensions.
  if (wrap === 1) return index & (size - 1)
  if (wrap === 2) return (index & size ? ~index : index) & (size - 1)
  return index < 0 ? 0 : size - 1
}

// Interpolate two packed RGBA channels at a time. GX samples at texel centers.
function lerp(a, b, t) {
  const mask = 0x00ff00ff, inv = 256 - t
  const ga = (a & mask) * inv + (b & mask) * t + 0x800080
  const rb = (a >>> 8 & mask) * inv + (b >>> 8 & mask) * t + 0x800080
  return ga >>> 8 & mask | rb & 0xff00ff00
}

function linear(image, s, t, wrapS, wrapT) {
  const { width, height, pixels } = image
  const x = s * width - 0.5, y = t * height - 0.5
  const ix = Math.floor(x), iy = Math.floor(y)
  const left = texel(ix, width, wrapS), right = texel(ix + 1, width, wrapS)
  const top = texel(iy, height, wrapT) * width, bottom = texel(iy + 1, height, wrapT) * width
  const dx = Math.round((x - ix) * 256)
  return lerp(lerp(pixels[top + left], pixels[top + right], dx),
    lerp(pixels[bottom + left], pixels[bottom + right], dx), Math.round((y - iy) * 256))
}

function over(color, base) {
  const a = color & 255, b = (base & 255) * (1 - a / 255)
  const mixed = lerp(base, color, Math.round(a / (a + b) * 256))
  return mixed & 0xffffff00 | Math.round(a + b)
}

// The two environment maps share their texture coordinates. Pack gloss
// into the unused alpha component so each fragment needs just one lookup.
const lighting = new WeakMap()
function environment({ light, gloss }) {
  if (!lighting.has(light)) {
    const { width, height } = gloss
    const pixels = new Uint32Array(width * height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        const rgb = linear(light, (x + 0.5) / width, (y + 0.5) / height, 0, 0)
        pixels[i] = rgb & 0xffffff00 | gloss.pixels[i] >>> 24
      }
    }
    lighting.set(light, { width, height, pixels })
  }
  return lighting.get(light)
}

// BWorld samples its silhouette one pixel to either side. Read only the
// depth mask here so the outline cannot spread as the buffer is traversed.
function outline({ n, colors, depth }) {
  const step = n >= 128 ? 2 : 1
  for (let y = step; y < n - step; y++) {
    const stop = y * n + n - step
    for (let i = y * n + step; i < stop; i++) {
      if (colors[i]) continue
      if (depth[i - step] > -Infinity || depth[i + step] > -Infinity ||
        depth[i - n * step] > -Infinity || depth[i + n * step] > -Infinity) {
        colors[i] = 0x080812f0
      }
    }
  }
}

function drawPart(part, model, projected, surface) {
  const { image, wrapS, wrapT, lit, indices, blend, cutoff = 0 } = part
  const map = lit ? environment(model) : null
  const { n, colors, depth } = surface
  for (let j = 0; j < indices.length; j += 3) {
    const a = indices[j] * 8, b = indices[j + 1] * 8, c = indices[j + 2] * 8
    const ax = projected[a], ay = projected[a + 1]
    const bx = projected[b], by = projected[b + 1]
    const cx = projected[c], cy = projected[c + 1]
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    // All fighter materials use GX_CULL_BACK. Outer gas and glow shells
    // have inward-facing polygons so their faces show through the front.
    if (area < 1e-6) continue
    const left = Math.max(0, Math.ceil(Math.min(ax, bx, cx)))
    const top = Math.max(0, Math.ceil(Math.min(ay, by, cy)))
    const right = Math.min(n - 1, Math.floor(Math.max(ax, bx, cx)))
    const bottom = Math.min(n - 1, Math.floor(Math.max(ay, by, cy)))
    const dx = (by - cy) / area, dy = (cx - bx) / area
    const ex = (cy - ay) / area, ey = (ax - cx) / area
    for (let y = top; y <= bottom; y++) {
      let u = dx * (left - cx) + dy * (y - cy)
      let v = ex * (left - cx) + ey * (y - cy)
      for (let x = left; x <= right; x++, u += dx, v += ex) {
        const w = 1 - u - v
        if (u < -1e-7 || v < -1e-7 || w < -1e-7) continue
        const pixel = y * n + x
        const z = projected[a + 2] * u + projected[b + 2] * v + projected[c + 2] * w
        if (z <= depth[pixel]) continue
        const s = projected[a + 6] * u + projected[b + 6] * v + projected[c + 6] * w
        const t = projected[a + 7] * u + projected[b + 7] * v + projected[c + 7] * w
        let color = linear(image, s, t, wrapS, wrapT)
        if (!(color & 255) || (color & 255) < cutoff) continue
        if (cutoff) color |= 255
        if (lit) {
          const nx = projected[a + 3] * u + projected[b + 3] * v + projected[c + 3] * w
          const ny = projected[a + 4] * u + projected[b + 4] * v + projected[c + 4] * w
          const lx = 0.5 + nx * 0.5, ly = 0.5 - ny * 0.5
          const shade = linear(map, lx, ly, 0, 0)
          const nz = projected[a + 5] * u + projected[b + 5] * v + projected[c + 5] * w
          // Approximate the game's directional light and blend it with the
          // two environment textures using the model material's 114/255 mix.
          const lamp = Math.max(0, 0.28 * nx + 0.73 * ny + 0.62 * nz)
          const ambient = (128 + 127 * lamp) * (114 / 65025)
          const highlight = (shade & 255) * (141 / 255)
          const red = Math.min(255, (color >>> 24) * ((shade >>> 24) * (141 / 65025) + ambient) + highlight)
          const green = Math.min(255, (color >> 16 & 255) * ((shade >> 16 & 255) * (141 / 65025) + ambient) + highlight)
          const blue = Math.min(255, (color >> 8 & 255) * ((shade >> 8 & 255) * (141 / 65025) + ambient) + highlight)
          color = red << 24 | green << 16 | blue << 8 | (color & 255)
        }
        if (!blend) depth[pixel] = z
        colors[pixel] = blend && (color & 255) < 255 ? over(color, colors[pixel]) : color
      }
    }
  }
}

const turningFrames = new WeakMap()
const idleFrames = new WeakMap()
function frame(model, parts, cos, sin, turning, idle) {
  // A collection preview can turn through 360 degrees. The party stands
  // at the Wii camera angle, so a long tail behind the toy needs no extra
  // room. Keep a fixed scale through the entire animation in both views.
  const cache = turning ? turningFrames : idle ? idleFrames : null
  if (cache?.has(model)) return cache.get(model)
  if (cache && model.motion) {
    // Include the sweep of the wings and the root's vertical bob. Sampling
    // here is a one-time cost when a new model is first highlighted.
    parts = Array.from({ length: 12 }, (_, i) => pose(model, model.motion.frames * i / 12)).flat()
  }
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity
  let zmin = Infinity, zmax = -Infinity
  for (const { vertices: v } of parts) {
    for (let i = 0; i < v.length; i += 8) {
      const x = turning ? v[i] : cos * v[i] - sin * v[i + 2], y = v[i + 1]
      xmin = Math.min(xmin, x)
      xmax = Math.max(xmax, x)
      ymin = Math.min(ymin, y)
      ymax = Math.max(ymax, y)
      zmin = Math.min(zmin, v[i + 2])
      zmax = Math.max(zmax, v[i + 2])
    }
  }
  const x = (xmin + xmax) / 2, y = (ymin + ymax) / 2, z = (zmin + zmax) / 2
  if (!turning) {
    const extent = Math.max(xmax - xmin, ymax - ymin)
    const result = { x, y, extent, span: extent / (ymax - ymin) }
    cache?.set(model, result)
    return result
  }
  // Fit the whole sweep once so a turning preview has a fixed pivot and
  // scale even when its widest feature rotates out of view.
  // A slight view from above makes the feet, wings and tail easier to
  // distinguish during rotation. Flat atlas tiles use the Wii menu camera.
  const pitch = model.motion ? Math.PI * 8 / 180 : 0
  const cp = Math.cos(pitch), sp = Math.sin(pitch)
  let radius = 0, low = Infinity, high = -Infinity
  for (const { vertices: v } of parts) {
    for (let i = 0; i < v.length; i += 8) {
      const r = Math.sqrt((v[i] - x) ** 2 + (v[i + 2] - z) ** 2)
      radius = Math.max(radius, r)
      low = Math.min(low, cp * v[i + 1] - sp * r)
      high = Math.max(high, cp * v[i + 1] + sp * r)
    }
  }
  const result = { x, y: (low + high) / 2, z, cp, sp, extent: Math.max(2 * radius, high - low) }
  turningFrames.set(model, result)
  return result
}

function draw(model, target, tile, surface, angle, turning = false, elapsedMs = 0, idle = false) {
  const { size, width, columns, pixels } = target
  const { n, colors, depth } = surface
  colors.fill(0)
  depth.fill(-Infinity)
  check(Number.isFinite(angle), 'portrait angle')
  check(Number.isFinite(elapsedMs) && elapsedMs >= 0, 'portrait time')
  const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180)
  const clip = model.motion
  const parts = pose(model, clip ? elapsedMs * 0.06 * clip.rate % clip.frames : 0)
  const box = frame(model, parts, cos, sin, turning, idle)
  if (idle) target.span = box.span
  check(box.extent > 0 && Number.isFinite(box.extent), 'model bounds')
  // Leave room for the outline and the in-between poses on small tiles.
  const scale = n * (idle && n < 96 ? .89 : .92) / box.extent
  const xmid = turning ? cos * box.x - sin * box.z : box.x, ymid = box.y
  const zmid = turning ? sin * box.x + cos * box.z : 0
  const { cp = 1, sp = 0 } = box
  for (const part of parts) {
    const v = part.vertices
    const projected = new Float32Array(v.length)
    for (let i = 0; i < v.length; i += 8) {
      projected[i] = (cos * v[i] - sin * v[i + 2] - xmid) * scale + (n - 1) / 2
      const z = sin * v[i] + cos * v[i + 2] - zmid
      projected[i + 1] = (ymid - cp * v[i + 1] + sp * z) * scale + (n - 1) / 2
      projected[i + 2] = sp * v[i + 1] + cp * z
      const nx = v[i + 3], ny = v[i + 4], nz = v[i + 5]
      const magnitude = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
      projected[i + 3] = (cos * nx - sin * nz) / magnitude
      const depthNormal = sin * nx + cos * nz
      projected[i + 4] = (cp * ny - sp * depthNormal) / magnitude
      projected[i + 5] = (sp * ny + cp * depthNormal) / magnitude
      projected[i + 6] = v[i + 6]
      projected[i + 7] = v[i + 7]
    }
    drawPart(part, model, projected, surface)
  }
  if (model.outline) outline(surface)
  // Resolve four samples per output pixel, preserving the transparent edges.
  const start = size * (tile % columns + Math.floor(tile / columns) * width)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = (y * n + x) * 2
      let a = 0, r = 0, g = 0, b = 0
      for (let j = 0; j < 4; j++) {
        const c = colors[p + (j & 1) + (j >> 1) * n], alpha = c & 255
        a += alpha
        r += (c >>> 24) * alpha
        g += (c >> 16 & 255) * alpha
        b += (c >> 8 & 255) * alpha
      }
      if (!a) continue
      const out = (start + y * width + x) * 4
      pixels[out] = r / a
      pixels[out + 1] = g / a
      pixels[out + 2] = b / a
      pixels[out + 3] = a / 4
    }
  }
}

let previewSurface
function atlas(size, columns, count, turning = false) {
  check(Number.isInteger(size) && size > 0 && size <= 512 && columns >= 1 && count > 0,
    'portrait dimensions')
  const width = columns * size, height = Math.ceil(count / columns) * size, n = size * 2
  check(width * height <= 16 * 1024 * 1024, 'portrait atlas')
  const target = { size, columns, width, height, pixels: new Uint8ClampedArray(width * height * 4) }
  // Keep just one scratch buffer between preview frames. The output has
  // its own pixels so a caller can safely retain or transfer a frame.
  const surface = turning && previewSurface?.n === n ? previewSurface :
    { n, colors: new Uint32Array(n * n), depth: new Float32Array(n * n) }
  if (turning) previewSurface = surface
  return { target, surface }
}

export function portrait(model, size = 96, angle, elapsedMs) {
  const turning = angle !== undefined || elapsedMs !== undefined
  const { target, surface } = atlas(size, 1, 1, turning)
  draw(model, target, 0, surface, angle === undefined ? model.camera.angle : angle, turning, elapsedMs)
  return target
}

export function idlePortrait(model, size, elapsedMs) {
  const { target, surface } = atlas(size, 1, 1, true)
  draw(model, target, 0, surface, model.camera.angle, false, elapsedMs, true)
  return target
}

export function portraits(appBytes, fighters, dol, size = 96) {
  const read = openModels(appBytes, dol)
  const { target, surface } = atlas(size, Math.min(16, fighters.length), fighters.length)
  const seen = new Set()
  for (const fighter of fighters) {
    const tile = fighter.icon
    check(Number.isInteger(tile) && tile >= 0 && tile < fighters.length && !seen.has(tile), 'portrait index')
    seen.add(tile)
    const model = read(fighter)
    draw(model, target, tile, surface, model.camera.angle)
  }
  return target
}
