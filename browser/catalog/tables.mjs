import { check, view } from './resources.mjs'

// Read only literal arguments to known table constructors. The PKC scripts
// are never executed here. Their final count words describe VM stack values,
// so a float with its payload still contributes exactly one argument.
function instructions(bytes) {
  check(bytes?.length >= 32, 'table script')
  const data = view(bytes)
  const size = data.getUint32(8)
  check(data.getUint32(0) === 0x706b1a20 && size % 4 === 0 && size <= bytes.length - 32, 'PKC header')
  return Uint32Array.from({ length: size / 4 }, (_, i) => data.getUint32(32 + 4 * i))
}

function argumentsAt(code, from, end) {
  const values = []
  const number = new DataView(new ArrayBuffer(4))
  for (let i = from; i < end; i++) {
    const word = code[i]
    if ((word >>> 24) === 0x40) values.push(word << 8 >> 8)
    else if (word === 0x41000000 && i + 1 < end) {
      number.setUint32(0, code[++i])
      values.push(number.getFloat32(0))
    } else if (word === 0x03000000 && values.length) values[values.length - 1] *= -1
    else check(false, 'table argument')
  }
  return values
}

// SetAll / SetWazaLevel override the row for one form. The corresponding
// ForAllFormno calls supply a common row when no override exists.
export function speciesRows(bytes, method) {
  const code = instructions(bytes)
  const common = new Map(), forms = new Map()
  for (let i = 1; i < code.length; i++) {
    if (code[i] !== 0x280001ff) continue // GetPiiProp
    const count = code[i + 1]
    if ((code[i - count] >>> 24) !== 0x40) continue // skip helper taking local parameters
    check(count === 1 || count === 2, 'species reference')
    const species = code[i - count] - 0x40000000
    const form = count === 2 ? code[i - 1] - 0x40000000 : 0
    check(species >= 1 && species <= 495 && form >= 0 && form < 32, 'species or form')
    const end = code.indexOf(0x1f000000, i + 2) - 2
    const all = code[end] === method + 1
    check(end >= i + 2 && (all || code[end] === method), 'species table call')
    const values = argumentsAt(code, i + 2, end)
    check(code[end + 1] === values.length + 1, 'species table length')
    const rows = all ? common : forms
    const key = all ? species : species * 32 + form
    check(!rows.has(key), 'duplicate species row')
    rows.set(key, values)
    i = end + 2
  }
  return (species, form) => forms.get(species * 32 + form) ?? common.get(species)
}

export function moveRows(bytes, names, types, descriptions) {
  const code = instructions(bytes)
  const rows = new Map()
  for (let i = 1; i < code.length; i++) {
    if (code[i] !== 0x28000280 || code[i + 1] !== 44) continue // SetWazaDescRow
    const start = code.lastIndexOf(0x1f000000, i) + 1
    if (code[start] === 0x40000001 && code[start + 1] === 0x03000000) continue // column names
    const row = argumentsAt(code, start, i)
    const id = row[0]
    check(row.length === 44 && id === rows.size + 1 &&
      row[1] === 0x80000 + id && row[11] === 0x90000 + id - 1, 'move identifiers')
    // WDC_TYPE, WDC_STAR, WDC_DESC and WDC_ATP. The next column is enemy damage.
    const name = names[row[1] & 0xffff], type = types[row[3]]
    const description = descriptions[row[11] & 0xffff], stars = row[10], power = row[12]
    check(name && type && typeof description === 'string' && Number.isInteger(stars) &&
      stars >= 0 && stars <= 5 && Number.isInteger(power) && power >= 0, 'move record')
    // CWaza uses RANGE_TYPE and RANGE_LENGTH together. A dash's length
    // describes its hit area, while a projectile can travel that distance.
    // Use the player's before/pose/after/next timings for CPU input pacing.
    const rangeType = row[5], rangeLength = row[6]
    const timing = [row[25], row[24], row[22], row[27]]
    check(Number.isInteger(rangeType) && rangeType >= 0 && rangeType <= 18 &&
      Number.isFinite(rangeLength) && timing.every(n => Number.isInteger(n) && n >= 0), 'move range or timing')
    const cycleFrames = timing.reduce((sum, n) => sum + n, 0)
    rows.set(id, { id, name, type, stars, power, description, rangeType, rangeLength, cycleFrames })
  }
  check(rows.size === names.length - 1, 'move count')
  return rows
}

// PiiPropData::SetWazaLevels. Group -6 stores level/move pairs. The other
// five groups store move IDs directly and are also queried by the move tutor.
export function learnset(values, records) {
  const leveled = [], extra = []
  let group = 0
  for (let i = 0; i < values.length; i++) {
    const next = values[i]
    if (next < 0) {
      check(Number.isInteger(next) && next >= -6, 'move group')
      group = next
      continue
    }
    const id = group === -6 ? values[++i] : next
    check(group && records.has(id) && id >= 54, 'learnable move')
    if (group === -6) {
      check(Number.isInteger(next) && next >= 1 && next <= 100, 'move level')
      leveled.push({ level: next, id })
    } else extra.push(id)
  }
  const ids = [...new Set([...leveled.map(x => x.id), ...extra])]
  return { ids, leveled }
}
