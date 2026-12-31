import { check, executable, models, speciesData } from './resources.mjs'
import { brres, textureLibrary } from './brres.mjs'
import { idleClips, skeleton } from './motion.mjs'

// Vertex arrays are local to a rigid bone, with blended vertices already
// expressed in model coordinates for the bind pose.
function vertexTable(file, p) {
  const { d, bytes, u16, u32, address } = file
  const at = address(p, 8), type = u32(p + 24), step = bytes[p + 29]
  const count = u16(p + 30), scale = 2 ** -bytes[p + 28]
  const width = [1, 1, 2, 2, 4][type]
  check(width && step % width === 0 && at + count * step <= p + u32(p), 'vertex array')
  const stride = step / width
  const values = new Float32Array(count * stride)
  for (let i = 0; i < values.length; i++) {
    const k = at + i * width
    const raw = type === 0 ? bytes[k] : type === 1 ? d.getInt8(k) :
      type === 2 ? u16(k) : type === 3 ? d.getInt16(k) : d.getFloat32(k)
    values[i] = raw * scale
  }
  return { values, stride, count }
}

function shape(file, p, geometry) {
  const { d, bytes, u16, u32, address } = file
  const { bones, positions, normals, coords } = geometry
  const pos = positions[u16(p + 72)], nrm = normals[u16(p + 74)], tex = coords[u16(p + 80)]
  const descriptor = u32(p + 12), fixed = d.getInt32(p + 8), count = u32(p + 64)
  // All fighters use byte indices for position, normal and the first UV.
  // The variable component is a direct GX position/texture matrix selection.
  check(pos && nrm && tex && [0x1400, 0x1401, 0x140d].includes(descriptor) &&
    u32(p + 16) === 2 && count <= 65535, 'fighter vertex format')
  let cur = address(p + 36, 8)
  const end = cur + u32(p + 40)
  check(cur >= p && end <= p + u32(p) && end <= bytes.length, 'geometry stream')
  const slots = new Map()
  const vertices = new Float32Array(count * 8)
  const skin = new Uint8Array(count)
  const indices = []
  let n = 0
  while (cur < end) {
    const op = bytes[cur++]
    if (op === 0) continue
    if (op === 0x20 || op === 0x28 || op === 0x30) {
      // GX_LOAD_INDX_A assigns a matrix ID to a row in the XF register file.
      if (op === 0x20) slots.set((u16(cur + 2) & 0xfff) >> 2, u16(cur))
      cur += 4
      continue
    }
    const length = u16(cur)
    cur += 2
    check((op === 0x90 || op === 0x98) && n + length <= count, 'GX triangle batch')
    for (let i = 0; i < length; i++, n++) {
      const id = descriptor & 1 ? slots.get(bytes[cur++]) : fixed
      if (descriptor & 12) cur += 2
      const position = bytes[cur++], normal = bytes[cur++], coord = bytes[cur++]
      check(id >= 0 && id < 64 && position < pos.count && normal < nrm.count && coord < tex.count,
        'vertex reference')
      skin[n] = id
      const k = n * 8, matrix = bones.get(id)
      for (let j = 0; j < 2; j++) {
        const { values, stride } = j ? nrm : pos
        const index = (j ? normal : position) * stride
        const x = values[index], y = values[index + 1], z = stride === 3 ? values[index + 2] : 0
        const dest = k + j * 3
        if (matrix) {
          for (let q = 0; q < 3; q++) {
            const m = q * 4
            vertices[dest + q] = matrix[m] * x + matrix[m + 1] * y + matrix[m + 2] * z +
              (j ? 0 : matrix[m + 3])
          }
        } else {
          vertices[dest] = x
          vertices[dest + 1] = y
          vertices[dest + 2] = z
        }
      }
      vertices[k + 6] = tex.values[coord * 2]
      vertices[k + 7] = tex.values[coord * 2 + 1]
      if (op === 0x90 ? i % 3 === 2 : i >= 2) {
        if (op === 0x98 && i % 2) indices.push(n - 1, n - 2, n)
        else indices.push(n - 2, n - 1, n)
      }
    }
  }
  check(cur === end && n === count, 'triangle stream length')
  return { vertices, skin, indices: Uint16Array.from(indices) }
}

function decodeModel(bytes, texture, clip, rate) {
  const file = brres(bytes)
  const { d, u32, u16, address, dictionary, string } = file
  const p = file.group('3DModels').values().next().value
  check(u32(p) === 0x4d444c30 && u32(p + 8) === 11, 'MDL0 model')
  const group = i => dictionary(address(p, 16 + 4 * i))
  const bones = new Map(), nodes = group(1), commands = group(0)
  const motion = skeleton(file, nodes, commands.get('NodeMix'), clip, rate)
  for (const node of nodes.values()) {
    const matrix = Float32Array.from({ length: 12 }, (_, i) => d.getFloat32(node + 112 + 4 * i))
    bones.set(u32(node + 16), matrix)
  }
  const arrays = i => Array.from(group(i).values(), v => vertexTable(file, v))
  const geometry = { bones, positions: arrays(2), normals: arrays(3), coords: arrays(5) }
  const materials = Array.from(group(8).values(), m => {
    const info = address(m, 48)
    const image = texture(string(address(info, 0)))
    // The US models use linear sampling, plus either an alpha test or
    // source-over blending for the few textures with non-opaque texels.
    const display = address(m, 60)
    check(u32(info + 32) === 1 && u32(info + 36) === 1 && bytes[display + 1] === 0xf3,
      'material sampler')
    const cutoff = bytes[display + 4]
    return { image, wrapS: u32(info + 24), wrapT: u32(info + 28), lit: u32(m + 44) === 3, cutoff }
  })
  const shapes = Array.from(group(10).values())
  const parts = []
  for (const [name, start] of commands) {
    if (name !== 'DrawOpa' && name !== 'DrawXlu') continue
    for (let j = start; bytes[j] !== 1; j += 8) {
      const material = materials[u16(j + 1)], at = shapes[u16(j + 3)]
      check(bytes[j] === 4 && material && at && parts.length < 256, 'model draw list')
      parts.push({ ...shape(file, at, geometry), ...material, blend: name === 'DrawXlu' })
    }
  }
  return { parts, motion }
}

// Each triangle indexes interleaved [x,y,z,nx,ny,nz,u,v]. A single open
// operation shares the model directory, palette decoder and texture cache.
export function openModels(appBytes, dol) {
  const available = models(appBytes)
  const texture = textureLibrary(available.get('textures_1-151_387-492.brres'))
  const rom = executable(dol), row = speciesData(rom)
  const clip = idleClips(available.get('anim.brres'), rom)
  const cameras = rom.table(0x8035a1a0, 496 * 12)
  const light = texture('light_tex'), gloss = texture('high_light')
  return ({ species, form = 0 }) => {
    const data = row(species, form)
    const bytes = available.get(data.model)
    check(bytes, 'fighter model')
    const p = species * 12
    const camera = cameras.getInt32(p) ? {
      distance: cameras.getInt32(p) / 1000, height: cameras.getInt32(p + 4) / 1000,
      angle: cameras.getInt32(p + 8),
    } : { distance: 1, height: 0.5, angle: 20 }
    return { ...decodeModel(bytes, texture, clip(data.boneType), data.motionRate), camera, light, gloss,
      outline: true }
  }
}
