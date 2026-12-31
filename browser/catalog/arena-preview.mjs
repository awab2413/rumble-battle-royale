// US v1 battle arenas. The four minimaps are identical, so render each
// ground model with its own floor and scenery from the host's archive.
import { archive, lzh } from '../game/content.mjs'
import { brres, textureLibrary } from './brres.mjs'
import { check } from './resources.mjs'

const stages = {
  2: ['asphalt256', 'water256'],
  8: ['battle_08_yuka', 'sand_00'],
  6: ['battle_06_tetu', 'hagane_road_01'],
  4: ['battle_metal', 'test_stage_sky'],
}

const materials = new Set(['mark1', 'metal', 'metal_sita', 'stage_battle_lambert18', 'rope2'])

// These MDL0 arrays store signed bytes and fixed-point or floating-point
// vectors. Keep the native position, normal and texture coordinate indices.
function array(file, p) {
  const { bytes, d, u16, u32, address } = file
  const start = address(p, 8), format = u32(p + 24)
  const shift = bytes[p + 28], step = bytes[p + 29], count = u16(p + 30)
  const unit = [1, 1, 2, 2, 4][format]
  check(unit && step && step % unit === 0 && step / unit <= 4 &&
    start >= p && start + count * step <= p + u32(p) && start + count * step <= bytes.length,
    'arena vector array')
  const scale = 2 ** -shift
  return Array.from({ length: count }, (_, i) => Array.from({ length: step / unit }, (_, k) => {
    const j = start + i * step + k * unit
    return scale * (format === 0 ? bytes[j] : format === 1 ? d.getInt8(j) :
      format === 2 ? u16(j) : format === 3 ? d.getInt16(j) : d.getFloat32(j))
  }))
}

function drawGround(file, key, draw) {
  const { bytes, u16, u32, address, dictionary } = file
  const model = file.group('3DModels').get('ground_' + key)
  check(model && u32(model) === 0x4d444c30 && u32(model + 8) === 11, 'arena model')
  const group = i => dictionary(address(model, 16 + i * 4))
  const names = [...group(8).keys()], shapes = [...group(10).values()]
  const arrays = i => Array.from(group(i).values(), p => array(file, p))
  const positions = arrays(2), normals = arrays(3), uv = arrays(5)
  for (const [cmd, start] of group(0)) {
    if (cmd !== 'DrawOpa' && cmd !== 'DrawXlu') continue
    for (let j = start; bytes[j] !== 1; j += 8) {
      const material = names[u16(j + 1)], p = shapes[u16(j + 3)]
      check(bytes[j] === 4 && p && material, 'arena draw command')
      if (!materials.has(material)) continue
      const pos = positions[u16(p + 72)], nrm = normals[u16(p + 74)]
      // Rank C includes a mirrored set of posts and ropes under the water.
      if (pos.every(v => v[1] < -1.8)) continue
      const desc = u32(p + 12), tex = u32(p + 16)
      check(u32(p + 8) === 0 && [0x1400, 0x1600, 0x1e00, 0x5400].includes(desc) &&
        [2, 10, 42].includes(tex), 'arena vertex format')
      const coords = Array.from({ length: tex === 2 ? 1 : tex === 10 ? 2 : 3 },
        (_, i) => uv[u16(p + 80 + 2 * i)])
      let at = address(p + 36, 8)
      const end = at + u32(p + 40)
      check(at >= p && end <= p + u32(p) && end <= bytes.length, 'arena display list')
      while (at < end) {
        const op = bytes[at++]
        if (!op) continue
        check(op === 0x90 || op === 0x98, 'arena triangle batch')
        const count = u16(at)
        at += 2
        let a, b
        for (let i = 0; i < count; i++) {
          const xyz = pos[desc & 0x200 ? u16(at) : bytes[at]]
          at += desc & 0x200 ? 2 : 1
          const normal = nrm[desc & 0x800 ? u16(at) : bytes[at]]
          at += desc & 0x800 ? 2 : 1
          if (desc & 0x4000) at++ // color index
          const maps = coords.map(table => table[bytes[at++]])
          check(at <= end && xyz && normal && maps.every(Boolean), 'arena vertex')
          const c = draw.vertex(xyz, normal, maps)
          if (op === 0x98 ? i >= 2 : i % 3 === 2) draw.triangle(a, b, c, material)
          a = b
          b = c
        }
      }
    }
  }
}

// The arena textures are opaque. Work in packed RGB until the final resolve.
function scale(rgb, value) {
  const r = Math.min(255, (rgb >>> 16) * value)
  const g = Math.min(255, (rgb >> 8 & 255) * value)
  const b = Math.min(255, (rgb & 255) * value)
  return r << 16 | g << 8 | b
}

function add(a, b) {
  return Math.min(255, (a >>> 16) + (b >>> 16)) << 16 |
    Math.min(255, (a >> 8 & 255) + (b >> 8 & 255)) << 8 | Math.min(255, (a & 255) + (b & 255))
}

function mean(a, b, c, d) {
  return (((a & 0xff00ff) + (b & 0xff00ff) + (c & 0xff00ff) + (d & 0xff00ff)) >>> 2 & 0xff00ff) |
    (((a & 0xff00) + (b & 0xff00) + (c & 0xff00) + (d & 0xff00)) >>> 2 & 0xff00)
}

// The floor tiles repeat eight times across the ring. Reduce them first
// so the metal tread and asphalt do not shimmer at thumbnail resolution.
function sampler(image, repeat = 1, levels = 0) {
  let { width, height } = image
  let pixels = image.pixels.map(c => c >>> 8)
  while (levels--) {
    const reduced = new Uint32Array(pixels.length / 4)
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const p = y * width + x
        reduced[y * width / 4 + x / 2] = mean(pixels[p], pixels[p + 1],
          pixels[p + width], pixels[p + width + 1])
      }
    }
    pixels = reduced
    width /= 2
    height /= 2
  }
  function coord(t, size) {
    const i = Math.floor(t * size)
    if (!repeat) return Math.min(size - 1, Math.max(0, i))
    return (repeat === 2 && i & size ? ~i : i) & (size - 1)
  }
  return (u, v) => pixels[coord(u, width) + coord(v, height) * width]
}

function shader(map, common, local, width) {
  const [floorKey, sceneKey] = stages[map]
  const floor = sampler((map === 4 ? common : local)(floorKey), 1, width > 512 ? 1 : 2)
  const scene = sampler((map === 2 ? common : local)(sceneKey))
  const logo = sampler(common('mark256'), 2)
  const detail = map === 6 ? sampler(local('battle_06_col'), 0) : null
  const post = sampler(common('battle_hasira'))
  const rope = sampler(common('battle_rope'), 0)
  const metal = sampler(common('battle_metal'))
  const rail = sampler(common('battle_01_occ'))
  const base = sampler(common('battle_01_sita_occ'))
  function surface(material, light, u, v, s, t, h, k) {
    switch (material) {
      case 'mark1': {
        const ink = logo(s, t)
        let color = map === 4 ? floor(h * 0.25, k * 2) : floor(h, k)
        if (detail) color = add(color, scale(detail(s / 2, t / 2 + 0.5), 0.5))
        const spot = Math.max(0, 1 - (s - 1) ** 2 - t ** 2)
        const paint = 1 - ((ink >>> 16) - (ink & 255)) * 0.003
        return scale(add(paint === 1 ? color : scale(color, paint), ink), 0.86 + 0.36 * spot)
      }
      case 'rope2': return scale(rope(u, v), 0.72 + 1.9 * light)
      case 'stage_battle_lambert18': return scale(post(u, v), 0.44 + 0.92 * light)
      default: {
        const upper = material === 'metal'
        const occlusion = (upper ? rail : base)(u, v) & 255
        return scale(metal(s, t), (0.38 + 0.9 * light) * occlusion / (upper ? 220 : 300))
      }
    }
  }
  function background(x, z, u, v) {
    if (map === 4) return scene(u * 0.9, v * 0.85 + 0.08)
    const span = map === 6 ? 13 : 16
    const color = scene(x / span + 0.5, z * 2 / span + 0.5)
    // Screen the submerged edge and soften the shadow around the platform.
    const d = Math.max(Math.abs(x), Math.abs(z), (Math.abs(x) + Math.abs(z)) * 0.66)
    return scale(color, 0.56 + 0.44 * Math.min(1, Math.max(0, (d - 7) / 2)))
  }
  return { surface, background }
}

function render(file, key, paint, width) {
  const w = width * 2, h = width, pitch = 28 * Math.PI / 180, yaw = 12 * Math.PI / 180
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw)
  const factor = w / 21.5, center = h / 2 - factor * 0.24
  // Two diagonal subsamples keep the thin ropes visible without paying
  // for four full shading passes during the menu's first load.
  const depth = new Float32Array(width * h).fill(-Infinity)
  const colors = new Uint32Array(width * h)
  function vertex([x, y, z], [nx, ny, nz], uv) {
    const forward = sy * x + cy * z
    const light = Math.max(0, -0.34 * nx + 0.8 * ny + 0.49 * nz)
    return {
      x: w / 2 + factor * (cy * x - sy * z),
      y: center + factor * (sp * forward - cp * y),
      z: sp * y + cp * forward, light,
      u: uv[0][0], v: uv[0][1], s: uv[1]?.[0] ?? 0, t: uv[1]?.[1] ?? 0,
      h: uv[2]?.[0] ?? 0, k: uv[2]?.[1] ?? 0,
    }
  }
  function triangle(a, b, c, material) {
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    if (Math.abs(area) < 1e-6) return
    const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x)))
    const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y)))
    const x1 = Math.min(w - 1, Math.floor(Math.max(a.x, b.x, c.x)))
    const y1 = Math.min(h - 1, Math.floor(Math.max(a.y, b.y, c.y)))
    const dx = (b.y - c.y) / area, dy = (c.x - b.x) / area
    const ex = (c.y - a.y) / area, ey = (a.x - c.x) / area
    for (let y = y0; y <= y1; y++) {
      const left = x0 + ((x0 + y) & 1)
      let i = dx * (left - c.x) + dy * (y - c.y)
      let j = ex * (left - c.x) + ey * (y - c.y)
      for (let x = left; x <= x1; x += 2, i += dx * 2, j += ex * 2) {
        const k = 1 - i - j
        if (i < -1e-6 || j < -1e-6 || k < -1e-6) continue
        const at = y * width + (x >> 1), z = i * a.z + j * b.z + k * c.z
        if (z < depth[at]) continue
        depth[at] = z
        colors[at] = paint.surface(material, i * a.light + j * b.light + k * c.light,
          i * a.u + j * b.u + k * c.u, i * a.v + j * b.v + k * c.v,
          i * a.s + j * b.s + k * c.s, i * a.t + j * b.t + k * c.t,
          i * a.h + j * b.h + k * c.h, i * a.k + j * b.k + k * c.k)
      }
    }
  }
  drawGround(file, key, { vertex, triangle })
  const pixels = new Uint8ClampedArray(width * (width / 2) * 4)
  let out = 0
  for (let y = 0; y < h; y++) {
    const forward = ((y - center) / factor - cp * 1.24) / sp
    for (let x = y & 1; x < w; x += 2) {
      const i = y * width + (x >> 1)
      if (depth[i] === -Infinity) {
        const dx = (x - w / 2) / factor
        colors[i] = paint.background(dx * cy + forward * sy, forward * cy - dx * sy, x / w, y / h)
      }
      if (!(y & 1)) continue
      const a = colors[i], b = colors[i - width]
      const rgb = (a & b) + (((a ^ b) & 0xfefefe) >>> 1)
      pixels[out++] = rgb >>> 16
      pixels[out++] = rgb >>> 8 & 255
      pixels[out++] = rgb & 255
      pixels[out++] = 255
    }
  }
  return { width, height: width / 2, pixels }
}

export function arenaPreviews(appBytes, width = 448) {
  check(Number.isInteger(width) && width >= 128 && width <= 768 && !(width & 1), 'arena preview size')
  const files = archive(appBytes)
  function resource(key) {
    const bytes = files.get('stage/battle/' + key + '.arc.cx')
    check(bytes, 'arena archive')
    return archive(lzh(bytes)).get('stage.brres')
  }
  const common = textureLibrary(resource('common'))
  const result = {}
  for (const map of [2, 8, 6, 4]) {
    const key = String(map).padStart(2, '0'), stage = resource(key)
    const paint = shader(map, common, textureLibrary(stage), width)
    result[map] = render(brres(stage), key, paint, width)
  }
  return result
}
