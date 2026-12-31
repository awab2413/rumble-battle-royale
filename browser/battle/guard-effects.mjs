// US v1, custom arenas only. Three short particles drawn by Rumble's own
// effect manager. Their position, orientation, camera scale and timing
// belong to the game. Only the two dedicated guard moves and the unused
// "test" emitter are involved. Do not replace a shared texture such as kabe.
// Format reference https://wiki.tockdom.com/wiki/BREFF_(File_Format)
import { guardAllocation, GUARD_BYTES } from '../bootstrap/slot.mjs'

const effects = 0x91957200, textures = 0x91a9b7a0
const shell = effects + 0x129284, flash = effects + 0x55a34, star = effects + 0x114248
const kabe = textures + 0x5700

const clamp = x => Math.min(1, Math.max(0, x))
const band = (x, width) => Math.exp(-((x / width) ** 2))
const fade = (from, to, x) => clamp((x - from) / (to - from))

// A shallow curved patch of hexagons. Project the two staggered rows onto
// the front of a dome, keeping the middle mostly clear around the model.
// Each tile lights up as a unit, starting low on the toy and traveling up.
const shieldSize = 128, times = [0, 1, 2, 3, 4, 6, 8, 14, 22]
const sweep = [-.22, .02, .34, .72, 1.04, 1.34, 2, 2, 2]
const root3 = Math.sqrt(3)
const nearest = x => x - Math.round(x)
const pos = (i, n) => (i + .5) * 2 / n - 1

function shieldPictures() {
  const pictures = times.map(() => new Uint32Array(shieldSize * shieldSize))
  for (let i = 0; i < pictures[0].length; i++) {
    const x = pos(i % shieldSize, shieldSize), y = pos(Math.floor(i / shieldSize), shieldSize)
    const r = Math.hypot(x, y)
    if (r > .97) continue
    const z = Math.sqrt(Math.max(0, 1 - (r / .948) ** 2))
    const k = 1 / (1 - .62 * (1 - z))
    const a = x * k / .37, b = y * k / .37 - .03
    const u0 = nearest(a / root3) * root3, v0 = nearest(b / 3) * 3
    const u1 = nearest(a / root3 - .5) * root3, v1 = nearest(b / 3 - .5) * 3
    const even = u0 * u0 + v0 * v0 < u1 * u1 + v1 * v1
    const u = even ? u0 : u1, v = even ? v0 : v1
    const tileX = a - u, tileY = b - v
    const radius = .37 * Math.hypot(tileX, tileY)
    const elevation = (tileY + .03) * .37 / (1 + .21 * radius * radius)
    const height = clamp((.9 - elevation + .11 * Math.abs(tileX)) / 1.8)
    const gap = root3 / 2 - Math.max(Math.abs(u), (Math.abs(u) + root3 * Math.abs(v)) / 2)
    const edge = band(gap - .012, .035 + .028 * k)
    const wash = fade(.24, .94, r), border = fade(.43, .86, r)
    const side = clamp(.5 - .38 * u - .43 * v)
    const outer = band(r - .889, .09)
    const strength = .23 + .34 * side + .28 * wash + .13 * border + .18 * band(r - .863, .142)
    const face = (.10 + .88 * wash) * strength + .51 * edge * (.23 + .83 * border) + .04 * outer
    const mask = fade(.968, .937, r) * (.6 + .4 * fade(-.04, .015, gap))
    for (let j = 0; j < times.length; j++) {
      const wave = band(sweep[j] - height, .226)
      const lit = clamp(.84 * edge + .42 * wave + .15 * side * border + .19 * outer)
      const shade = (.78 + .22 * side) * (1 - lit)
      const visibility = j < 5 ? .19 + .81 * fade(-.24, .055, sweep[j] - height) :
        j < 7 ? 1 : j === 7 ? .84 : (.57 + .43 * height) * (.22 + .78 * fade(.06, .8, height))
      pictures[j][i] = rgba(6 * shade + 222 * lit, 251 * shade + 255 * lit,
        171 * shade + 231 * lit, clamp(face + .34 * wave) * mask * visibility)
    }
  }
  return pictures
}

function spark(x, y, perfect) {
  const r = Math.hypot(x, y), t = Math.atan2(y, x)
  const points = Math.max(0, Math.cos(t * (perfect ? 5 : 4) - .5)) ** 4
  const rays = Math.max(0, Math.cos(t * 9 - 1.7)) ** 10
  const radius = .23 + .52 * points + (perfect ? .23 : .09) * rays
  const core = fade(radius, radius - .115, r)
  const alpha = band(r, .48) * .77 + core + (perfect ? .32 * band(r - .56, .036) : 0)
  return perfect ? rgba(255, 154 + 101 * core, 22 + 193 * core ** 3, alpha)
    : rgba(60 + 195 * core, 206 + 49 * core, 255, alpha)
}

function rgba(r, g, b, a) {
  return (Math.round(255 * clamp(a)) << 24) | (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)
}

// Generate once per boot. A rematch restores the selector's original
// memory and reuses the same pixels, including when two seats guard at once.
let frames
function sparks(size, perfect) {
  return Uint32Array.from({ length: size * size }, (_, i) =>
    spark(pos(i % size, size), pos(Math.floor(i / size), size), perfect))
}

// GX_RGBA8 stores each 4 by 4 tile as two planes of 16-bit pairs.
function sprite(mem, p, pixels, limit) {
  const size = Math.sqrt(pixels.length)
  if (p + 64 + size * size * 4 > limit) throw Error('Guard texture exceeds its allocation.')
  for (let i = 0; i < 64; i += 4) mem.write(p + i, mem.word(kabe + i))
  mem.write(p + 4, size << 16 | size)
  mem.write(p + 8, size * size * 4)
  mem.write(p + 12, 0x06000000)
  mem.write(p + 28, p + 64)
  let dest = p + 64
  for (let y = 0; y < size; y += 4) for (let x = 0; x < size; x += 4) {
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i += 2) {
      const offset = (y + j) * size + x + i
      const a = pixels[offset], b = pixels[offset + 1]
      mem.write(dest, a & 0xffff0000 | b >>> 16)
      mem.write(dest + 32, a << 16 | b & 0xffff)
      dest += 4
    }
    dest += 32
  }
  return dest
}

// NW4R linear keyframes. A linked XY scale is a float. Opacity is a byte
// with two-byte alignment. Both are evaluated in the game on every update.
function curve(mem, address, life, keys, opacity, limit) {
  const stride = opacity ? 14 : 16
  const data = new DataView(new ArrayBuffer((36 + stride * keys.length + 3) & ~3))
  if (address + data.byteLength > limit) throw Error('Guard animation exceeds its allocation.')
  data.setUint32(0, opacity ? 0xac030001 : 0xac180301)
  data.setUint16(8, life)
  data.setUint32(12, data.byteLength - 32)
  data.setUint16(32, keys.length)
  keys.forEach(([frame, value], i) => {
    const key = 36 + stride * i
    data.setUint16(key, frame)
    if (opacity) data.setUint8(key + 12, value)
    else data.setFloat32(key + 12, value)
  })
  for (let i = 0; i < data.byteLength; i += 4) mem.write(address + i, data.getUint32(i))
  return data.byteLength
}

// An already resolved NW4R texture animation. Each key selects an image
// by index in the name table. Each particle has its own age in game time.
function sequence(mem, address, life, images, limit) {
  const n = images.length, table = address + 36 + 16 * n
  const bytes = 40 + 20 * n
  if (address + bytes > limit) throw Error('Guard sequence exceeds its allocation.')
  for (let i = 0; i < bytes; i += 4) mem.write(address + i, 0)
  mem.write(address, 0xac680401)
  mem.write(address + 8, life << 16)
  mem.write(address + 12, 4 + 16 * n)
  mem.write(address + 24, 4 + 4 * n)
  mem.write(address + 32, n << 16)
  mem.write(table, n << 16)
  images.forEach((ptr, i) => {
    mem.write(address + 36 + 16 * i, times[i] << 16)
    mem.write(address + 48 + 16 * i, i)
    mem.write(table + 4 + 4 * i, ptr)
  })
  return bytes
}

function emitter(mem, fx, images, tracks, limit, { diameter, height, forward, life, size, opacity }) {
  const put = (i, value) => mem.write(fx + i, value)
  const scalar = new Float32Array(1), bits = new Uint32Array(scalar.buffer)
  const float = (i, x) => { scalar[0] = x; put(i, bits[0]) }
  // Emit one camera-facing particle, attached to the moving actor.
  put(8, 0x40000040)
  put(12, 0x8009)
  put(0x10, 1 << 16 | life)
  for (let i = 0x14; i < 0x68; i += 4) put(i, 0)
  float(0x18, 1)
  put(0x20, 0x00006400)
  float(0x84, height)
  float(0x88, forward)
  put(0x9c, fx === shell ? 0x601d0707 : 0x601c0707) // depth-test the shield against the toy
  put(0xf8, 0x01040500) // source alpha, inverse source alpha
  put(0x158, 0xffffffff)
  float(0x168, diameter)
  float(0x16c, diameter)
  float(0x170, 1)
  float(0x174, 1)
  put(0x1c0, images[0])
  const curves = []
  function add(bytes) {
    curves.push([tracks, bytes])
    tracks += bytes
  }
  add(curve(mem, tracks, life, size, false, limit))
  add(curve(mem, tracks, life, opacity, true, limit))
  if (images.length > 1) add(sequence(mem, tracks, life, images, limit))
  put(0x1f4, curves.length << 16)
  curves.forEach(([ptr, bytes], i) => {
    put(0x1f8 + 4 * i, ptr)
    put(0x1f8 + 4 * (curves.length + i), bytes)
  })
  put(0x1f8 + 8 * curves.length, 0)
  return tracks
}

export function installGuardEffects(mem, life) {
  const base = guardAllocation(mem), limit = base + GUARD_BYTES
  const start = Math.ceil(base / 32) * 32
  // Check the already-relocated resources before changing any emitter.
  if (!base || mem.word(kabe + 4) !== 0x400040 ||
      mem.word(effects) !== 0x52454646 || mem.word(textures) !== 0x52454654 ||
      mem.word(kabe + 28) !== kabe + 64 || mem.word(shell + 0x1c0) !== kabe ||
      mem.word(shell) !== effects + 0xb516 || mem.word(flash) !== effects + 0x235e ||
      mem.word(star) !== effects + 0xa6f2 || [shell, flash, star].some(fx => mem.word(fx + 4) !== 0x14c) ||
      mem.word(flash + 0x154) !== 0xa8 || mem.word(star + 0x154) !== 0x9c ||
      mem.word(shell + 0x154) !== 0x9c) throw Error('Unexpected US guard effect data.')

  frames ??= { shell: shieldPictures(), flash: sparks(80, false), star: sparks(96, true) }
  let tracks = start
  function upload(pixels) {
    const ptr = tracks
    tracks = sprite(mem, ptr, pixels, limit)
    return ptr
  }
  const dome = frames.shell.map(upload)
  const ice = upload(frames.flash), gold = upload(frames.star)
  for (const target of [flash, star]) {
    for (let i = 4; i < 0x1f4; i += 4) mem.write(target + i, mem.word(shell + i))
  }
  tracks = emitter(mem, shell, dome, tracks, limit, {
    diameter: .697, height: .35, forward: 0, life,
    size: [[0, .61], [2, 1.01], [4, 1.045], [7, .98], [10, 1], [life - 7, 1], [life - 3, .976], [life - 1, .94]],
    opacity: [[0, 245], [3, 255], [8, 244], [life - 4, 252], [life - 1, 216]],
  })
  tracks = emitter(mem, flash, [ice], tracks, limit, {
    diameter: .415, height: .32, forward: .655, life: 10,
    size: [[0, .45], [2, 1.09], [5, .82], [9, .23]],
    opacity: [[0, 255], [4, 255], [9, 0]],
  })
  emitter(mem, star, [gold], tracks, limit, {
    diameter: .566, height: .35, forward: .66, life: 14,
    size: [[0, .55], [2, 1.15], [5, .89], [10, .56], [13, .38]],
    opacity: [[0, 255], [4, 255], [9, 170], [13, 0]],
  })
}
