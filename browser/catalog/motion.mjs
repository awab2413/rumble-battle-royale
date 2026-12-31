// WPSE01's CPiiTex starts motion 0. Its CHR0 resource is shared by toys
// with the same skeleton. CPii keeps each toy's own joint positions below
// the root, even when the clip contains a different model's translations.
import { brres } from './brres.mjs'
import { check } from './resources.mjs'

function keys(file, p, format) {
  const { d, u16, u32 } = file
  const count = u16(p)
  check(count >= 1 && count <= 512 && format >= 1 && format <= 3, 'motion keys')
  const scale = d.getFloat32(p + 8), offset = d.getFloat32(p + 12)
  const values = new Float32Array(3 * count)
  for (let j = 0; j < count; j++) {
    const out = j * 3
    if (format === 1) { // FVS32
      const v = u32(p + 16 + 4 * j)
      values[out] = v >>> 24
      values[out + 1] = (v >>> 12 & 4095) * scale + offset
      values[out + 2] = (v << 20 >> 20) / 32
    } else if (format === 2) { // FVS48
      const q = p + 16 + 6 * j
      values[out] = d.getInt16(q) / 32
      values[out + 1] = u16(q + 2) * scale + offset
      values[out + 2] = d.getInt16(q + 4) / 256
    } else { // FVS96
      for (let k = 0; k < 3; k++) values[out + k] = d.getFloat32(p + 8 + 4 * (out + k))
    }
    check(!j || values[out] > values[out - 3], 'motion key order')
  }
  check(values.every(Number.isFinite), 'motion key value')
  return values
}

function track(file, p, root) {
  const flags = file.u32(p + 4)
  let cur = p + 8
  function channel(group, format) {
    if (!(flags & (1 << (22 + group)))) return null
    const uniform = !group && (flags & 16)
    const result = []
    for (let i = 0; i < (uniform ? 1 : 3); i++, cur += 4) {
      const fixed = !format || flags & (1 << (13 + group * 3 + i))
      result.push(fixed ? file.d.getFloat32(cur) : keys(file, p + file.u32(cur), format))
    }
    return uniform ? [result[0], result[0], result[0]] : result
  }
  const scale = channel(0, flags >>> 25 & 3)
  const rotation = channel(1, flags >>> 27 & 7)
  const translation = root ? channel(2, flags >>> 30) : null
  return { scale, rotation, translation }
}

export function idleClips(bytes, rom) {
  const file = brres(bytes), animations = file.group('AnmChr')
  const sets = rom.table(0x80359220, 13 * 76)
  const clips = new Map()
  return type => {
    check(type >= 0 && type < 13, 'skeleton type')
    if (!clips.has(type)) {
      const key = rom.string(sets.getUint32(type * 76 + 8))
      const p = animations.get(key)
      check(p && file.u32(p) === 0x43485230 && file.u32(p + 8) === 5, 'idle clip')
      const frames = file.u16(p + 32)
      const nodes = file.dictionary(file.address(p, 16))
      check(frames > 0 && frames <= 256 && nodes.size === file.u16(p + 34), 'idle clip length')
      const tracks = new Map()
      for (const [name, at] of nodes) tracks.set(name, track(file, at, name === 'ROOT'))
      clips.set(type, { frames, tracks })
    }
    return clips.get(type)
  }
}

export function skeleton(file, nodes, start, clip, rate) {
  const { d, u32, u16, bytes, address } = file
  const read = (at, count) => Float32Array.from({ length: count }, (_, i) => d.getFloat32(at + 4 * i))
  const bones = [], byAddress = new Map()
  for (const [name, at] of nodes) {
    const id = u32(at + 16)
    const parent = name === 'ROOT' ? -1 : byAddress.get(address(at, 92))
    check(id < 64 && parent !== undefined, 'skeleton joint')
    byAddress.set(at, id)
    bones.push({ id, parent, scale: read(at + 32, 3), rotation: read(at + 44, 3),
      translation: read(at + 56, 3), inverse: read(at + 160, 12), track: clip.tracks.get(name) })
  }
  // NodeMix maps the skinning matrices to weighted mixtures of bones.
  const mixes = []
  if (start) {
    for (let p = start; bytes[p] !== 1;) {
      const op = bytes[p], id = u16(p + 1)
      if (op === 5) {
        check(bones[u16(p + 3)]?.id === id, 'envelope joint')
        p += 5
        continue
      }
      const count = bytes[p + 3], weights = []
      check(op === 3 && id < 64 && count > 0 && count <= bones.length && mixes.length < 64,
        'skinning matrix')
      p += 4
      for (let i = 0; i < count; i++, p += 6) {
        const bone = u16(p), weight = d.getFloat32(p + 2)
        check(bones.some(b => b.id === bone) && weight >= 0 && weight <= 1, 'skinning weight')
        weights.push({ bone, weight })
      }
      mixes.push({ id, weights })
    }
  }
  check(rate > 0 && rate <= 1.27, 'motion rate')
  const nonUniform = bones.some(({ track }) => track?.scale?.some(v => v !== track.scale[0]))
  return { bones, mixes, frames: clip.frames, rate, nonUniform }
}

// NW4R stores each key's value and tangent. Slopes are per animation frame.
export function sample(keys, frame) {
  if (typeof keys === 'number') return keys
  if (frame <= keys[0]) return keys[1]
  for (let i = 3; i < keys.length; i += 3) {
    if (frame > keys[i]) continue
    const span = keys[i] - keys[i - 3], elapsed = frame - keys[i - 3]
    const t = elapsed / span
    return keys[i - 2] + t * t * (3 - 2 * t) * (keys[i + 1] - keys[i - 2]) +
      elapsed * (t - 1) * ((t - 1) * keys[i - 1] + t * keys[i + 2])
  }
  return keys[keys.length - 2]
}

function localMatrix(bone, frame) {
  const { track } = bone
  const at = seq => seq.map(keys => sample(keys, frame))
  const [sx, sy, sz] = track?.scale ? at(track.scale) : bone.scale
  const [x, y, z] = track?.rotation ? at(track.rotation) : bone.rotation
  const [u, v, w] = track?.translation ? at(track.translation) : bone.translation
  const deg = Math.PI / 180
  const a = Math.cos(x * deg), b = Math.sin(x * deg)
  const c = Math.cos(y * deg), d = Math.sin(y * deg)
  const e = Math.cos(z * deg), f = Math.sin(z * deg)
  return [
    c * e * sx, (b * d * e - a * f) * sy, (a * d * e + b * f) * sz, u,
    c * f * sx, (b * d * f + a * e) * sy, (a * d * f - b * e) * sz, v,
    -d * sx, b * c * sy, a * c * sz, w,
  ]
}

function multiply(a, b) {
  const m = new Float32Array(12)
  for (let row = 0; row < 12; row += 4) {
    for (let j = 0; j < 4; j++) {
      m[row + j] = a[row] * b[j] + a[row + 1] * b[j + 4] + a[row + 2] * b[j + 8] +
        (j === 3 ? a[row + 3] : 0)
    }
  }
  return m
}

function matrices(motion, frame) {
  const world = [], transforms = []
  for (const bone of motion.bones) {
    const local = localMatrix(bone, frame)
    const current = bone.parent < 0 ? local : multiply(world[bone.parent], local)
    world[bone.id] = current
    transforms[bone.id] = multiply(current, bone.inverse)
  }
  for (const { id, weights } of motion.mixes) {
    const result = new Float32Array(12)
    for (const { bone, weight } of weights) {
      const m = transforms[bone]
      for (let j = 0; j < 12; j++) result[j] += m[j] * weight
    }
    transforms[id] = result
  }
  return transforms
}

// The squashing and stretching clips need inverse-transpose normals.
// A rigid rotation can use the position matrix directly, as in CalcView.
function normalMatrix(m) {
  const [a, b, c, , d, e, f, , g, h, i] = m
  const u = e * i - f * h, v = f * g - d * i, w = d * h - e * g
  const det = a * u + b * v + c * w
  if (Math.abs(det) < 1e-8) return m
  return [
    u / det, v / det, w / det, 0,
    (c * h - b * i) / det, (a * i - c * g) / det, (b * g - a * h) / det, 0,
    (b * f - c * e) / det, (c * d - a * f) / det, (a * e - b * d) / det, 0,
  ]
}

export function pose(model, frame) {
  if (!model.motion) return model.parts
  const transforms = matrices(model.motion, frame)
  const normals = model.motion.nonUniform ? transforms.map(normalMatrix) : transforms
  return model.parts.map(part => {
    const v = part.vertices, vertices = new Float32Array(v.length)
    for (let i = 0; i < v.length; i += 8) {
      const id = part.skin[i / 8], m = transforms[id], n = normals[id]
      for (let j = 0; j < 3; j++) {
        const k = j * 4
        vertices[i + j] = m[k] * v[i] + m[k + 1] * v[i + 1] + m[k + 2] * v[i + 2] + m[k + 3]
        vertices[i + j + 3] = n[k] * v[i + 3] + n[k + 1] * v[i + 4] + n[k + 2] * v[i + 5]
      }
      vertices[i + 6] = v[i + 6]
      vertices[i + 7] = v[i + 7]
    }
    return { ...part, vertices }
  })
}
