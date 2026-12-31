// WPSE01_01. All game addresses below are PowerPC virtual addresses. The
// caller owns frame synchronization. Neither view includes the other bank.
export const MEM1 = 0x80000000
export const MEM2 = 0x90000000
export const PLAYER = 0x803a9320
export const ACTOR = 0x803a9448
const littleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1

function swap(value) {
  return littleEndian ? (((value & 255) << 24) | ((value & 0xff00) << 8) |
    ((value >>> 8) & 0xff00) | (value >>> 24)) >>> 0 : value
}

function bank(view, size, name) {
  if (!(view instanceof Uint8Array) || view.byteLength !== size || view.byteOffset % 4) {
    throw new TypeError(`${name} requires an aligned ${size}-byte Uint8Array`)
  }
  return new DataView(view.buffer, view.byteOffset, size)
}

function sharedWords(view) {
  return typeof SharedArrayBuffer !== 'undefined' && view.buffer instanceof SharedArrayBuffer
    ? new Uint32Array(view.buffer, view.byteOffset, view.byteLength / 4) : null
}

export class Memory {
  constructor({ mem1, mem2 }) {
    this.one = bank(mem1, 0x1800000, 'MEM1')
    this.two = bank(mem2, 0x4000000, 'MEM2')
    this.oneWords = sharedWords(this.one)
    this.twoWords = sharedWords(this.two)
    this.bits = new Uint32Array(1)
    this.scalar = new Float32Array(this.bits.buffer)
  }

  valid(p) {
    return Number.isInteger(p) && !(p & 3) &&
      ((p >= MEM1 && p <= 0x817ffffc) || (p >= MEM2 && p <= 0x93fffffc))
  }

  word(p) {
    if (!this.valid(p)) return 0
    const words = p < MEM2 ? this.oneWords : this.twoWords
    if (words) return swap(Atomics.load(words, (p & 0x0fffffff) >>> 2))
    return p < MEM2 ? this.one.getUint32(p - MEM1) : this.two.getUint32(p - MEM2)
  }

  float(p) {
    this.bits[0] = this.word(p)
    return this.scalar[0]
  }

  write(p, value) {
    if (!this.valid(p)) return
    // The CPU worker may still be running. Publish one whole aligned word,
    // including branch opcodes and shared_ptr fields, in a single store.
    const words = p < MEM2 ? this.oneWords : this.twoWords
    if (words) Atomics.store(words, (p & 0x0fffffff) >>> 2, swap(value))
    else if (p < MEM2) this.one.setUint32(p - MEM1, value)
    else this.two.setUint32(p - MEM2, value)
  }

  // Fallback script lookup on restore only. The worker normally knows the
  // locations from patching the PKCs, so a frame never walks all of RAM.
  *find(value) {
    const key = swap(value)
    for (const [view, base] of [[this.two, MEM2], [this.one, MEM1]]) {
      const words = new Uint32Array(view.buffer, view.byteOffset, view.byteLength / 4)
      for (let i = words.indexOf(key); i !== -1; i = words.indexOf(key, i + 1)) {
        yield base + i * 4
      }
    }
  }

  session() { return this.word(0x804b9000) }
  player(i) { return i >= 0 && i < 4 ? this.word(this.session() + 0x44 + i * 8) : 0 }
  enabled(i) {
    const p = this.player(i)
    return this.word(p) === PLAYER && this.word(p + 0x10) >>> 24 === 1
  }
  lock(i) { return this.word(this.player(i) + 0x30) }
  map() { return this.word(this.word(this.session() + 0xc4c) + 0x20) }
  mapID() { return this.word(this.word(this.map() + 12)) & 0xffff }
  arena() {
    const id = this.mapID()
    return id >= 0x702 && id <= 0x708 && !(id & 1)
  }
  playing() { return this.arena() && !(this.word(this.map() + 0x18) >>> 24) }
  species(toy) { return this.word(this.word(toy + 0x10)) >>> 23 }
  power(toy) { return this.word(toy + 0x64) }

  validToy(toy) {
    if (!this.valid(toy) || !this.valid(toy + 0x7c) || this.word(toy) !== toy) return false
    const ctrl = this.word(toy + 4)
    const refs = this.word(ctrl + 4)
    const dex = this.species(toy)
    const max = this.word(toy + 0x54)
    return this.valid(ctrl) && refs > 0 && refs < 10000 &&
      dex > 0 && dex < 510 && max > 0 && max < 100000
  }

  boxHead() { return this.word(this.session() + 0x3c) + 12 }

  roster() {
    const head = this.boxHead()
    const toys = new Set()
    let node = this.word(head)
    for (let i = 0; node && node !== head && i < 2000; i++, node = this.word(node)) {
      const toy = this.word(node + 8)
      if (this.validToy(toy) && this.power(toy)) toys.add(toy)
    }
    return [...toys]
  }
}
