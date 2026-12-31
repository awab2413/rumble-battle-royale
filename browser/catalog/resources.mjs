import { archive, lzh } from '../game/content.mjs'

export function check(ok, section) {
  if (!ok) throw Error('Unexpected US Rumble ' + section + '.')
}

export const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

// Translate Wii addresses through the supplied executable's section headers.
export function executable(dol) {
  check(dol?.length >= 216, 'executable header')
  const header = view(dol)
  const sections = []
  for (let i = 0; i < 18; i++) {
    const offset = header.getUint32(i * 4)
    const address = header.getUint32(72 + i * 4)
    const size = header.getUint32(144 + i * 4)
    if (!size) continue
    check(offset + size <= dol.length, 'executable section')
    sections.push({ address, offset, size })
  }
  function at(p, n) {
    const s = sections.find(s => p >= s.address && p + n <= s.address + s.size)
    check(s, 'executable address')
    const start = s.offset + p - s.address
    return dol.subarray(start, start + n)
  }
  return {
    table: (p, n) => view(at(p, n)),
    string(p) {
      const bytes = at(p, 1)
      const start = bytes.byteOffset - dol.byteOffset
      const end = dol.indexOf(0, start)
      check(end > start && end <= start + 64, 'model name')
      return new TextDecoder().decode(at(p, end - start))
    },
  }
}

// Keep the decoded model archive only for the lifetime of this local input.
const cache = new WeakMap()
export function models(app) {
  if (!cache.has(app)) {
    const bytes = archive(app).get('pii_1-151_387-492.arc.cx')
    check(bytes, 'model archive')
    cache.set(app, archive(lzh(bytes, 12 * 1024 * 1024)))
  }
  return cache.get(app)
}

export function speciesData(rom) {
  const rows = rom.table(0x8035df88, 560 * 28)
  const offsets = rom.table(0x80361cc8, 508 * 2)
  return (species, form) => {
    check(Number.isInteger(species) && species >= 1 && species <= 495 &&
      Number.isInteger(form) && form >= 0 && form < 32, 'species or form')
    const p = (offsets.getUint16(2 * species) + form) * 28
    check(p + 28 <= rows.byteLength && rows.getUint16(p) === (species << 7 | form << 2),
      'species record')
    // PiiSpeciesData::GetDefaultSex and GetModelName.
    const gender = rows.getUint8(p + 9)
    const sex = gender === 255 ? 2 : gender === 254 ? 1 :
      gender === 0 || (rows.getUint8(p + 10) & 0x40) ? 0 : 1
    const model = rom.string(rows.getUint32(p + 12 + 4 * (sex & 1))) + '.brres'
    return {
      boneType: rows.getUint8(p + 2) >> 4, motionRate: (rows.getUint8(p + 6) >> 1) / 100,
      model, sex, size: rows.getUint8(p + 3) >> 5, scale: (rows.getUint16(p + 4) >> 6) / 100,
      primary: rows.getUint8(p + 7) >> 3, secondary: rows.getUint8(p + 8) >> 3,
    }
  }
}
