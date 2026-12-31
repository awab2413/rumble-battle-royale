// US v1, disposable selector checkpoint only. Never replace pointers held by
// CPlayer, the list or the team box. Only use idle toys from installFreshSlot.
import { inspectSelector } from '../battle/selector.mjs'

export const LEVEL = 40
export const POWER = 700
const speciesData = 0x8035df88
const formOffsets = 0x80361cc8
const rows = 508
const columns = 20
const f = Math.fround

function check(condition, what) {
  if (!condition) throw Error('Cannot build teams. ' + what)
}

// PiiPropData.cpp GetPropertyRow. Other cosmetic forms use their species row.
function propertyRow(species, form) {
  const bases = { 386: 495, 413: 498, 487: 500, 492: 501, 479: 502 }
  return form && bases[species] ? bases[species] + form : species
}

function speciesRecord(m, species, form) {
  const pair = m.word(formOffsets + (species & ~1) * 2)
  const index = ((species & 1) ? pair & 0xffff : pair >>> 16) + form
  const p = speciesData + index * 28
  check(index < 560 && (m.word(p) >>> 18) === (species << 5 | form),
    'Unknown species or form.')
  const flags = m.word(p + 8), gender = flags >>> 16 & 255
  const sex = gender === 0 ? 0 : gender === 254 ? 1 : gender === 255 ? 2 : flags & 0x4000 ? 0 : 1
  check(m.valid(m.word(p + 12 + 4 * (sex & 1))), 'Missing model for this form.')
  return { p, sex }
}

// CPiiPersonalData_init.pkc PCs 0x1f0, 0x23b, 0x394 and 0x4db. The game
// recalculates these stats at every stage. CWaza.pkc also recomputes attack
// and defense at damage time, so changing the displayed power alone is unsafe.
function maxHp(h) {
  const base = Math.floor(f(f(f(h ** f(0.66)) * LEVEL) / 3))
  return Math.ceil(base * (LEVEL + 20) / 80 + 20)
}

function attackAtLevel(a) {
  return Math.floor(f(f(Math.sqrt(a)) * (LEVEL ** 2 / 2)) + 5)
}

export function balancedStats(attack, defense, vitality, speed) {
  for (const value of [attack, defense, vitality, speed]) {
    check(Number.isInteger(value) && value > 0 && value <= 255, 'Unexpected base stats.')
  }
  // Preserve each species' lean toward attack, defense or HP, while limiting
  // the advantage of rare and evolved toys. Keep a smaller speed difference.
  const d = Math.round(100 + 14 * (defense - attack) / (defense + attack))
  const h = Math.round(72 + 22 * (vitality - 0.7 * attack) / (vitality + 0.7 * attack))
  const spd = Math.round(60 + (speed - 60) / 2)
  const dp = Math.floor(d * LEVEL / 16 + 5)
  const hp = maxHp(h)
  // Invert floor((12 sqrt(AP) + DP + 0.9 HP) / 3.9)^1.1. Aim at
  // the center of the 386 bucket so native float rounding cannot change it.
  const ap = Math.round(((386.5 * 3.9 - dp - 0.9 * hp) / 12) ** 2)
  const a = Math.round(((ap - 5) / (LEVEL ** 2 / 2)) ** 2)
  const offset = ap - attackAtLevel(a)
  check(Math.abs(offset) <= 174, 'Attack is outside the level-40 adjustment range.')
  return { a, d, h, ap, dp, hp, spd, power: POWER, offset }
}

function seedFor(slot, offset, trainer) {
  // At level 40 AP varies by seed % 349 - 174 and DP by seed % 7 - 3.
  // Keep DP and Hidden Power (CWaza 0x1138, seed % 45 - 22) neutral.
  // Disjoint pairs of periods keep mirrors unique with an ordinary color.
  const stride = 349 * 7
  let seed = 2 * slot * stride * 45 + offset + 174
  while (seed % 7 !== 3) seed += 349
  while (seed % 45 !== 22) seed += stride
  if (((trainer ^ (trainer >>> 16) ^ seed ^ (seed >>> 16)) & 0xffff) < 8) seed += stride * 45
  return seed
}

function propertyTable(m) {
  // CGameSession::GetPiiPropData + PiiPropData::mProperties. MapPiiTable
  // includes an extra row at index zero, before the normal species rows.
  const table = m.session() + 0xc4
  const cells = m.word(table)
  const length = (rows + 1) * columns
  check(m.valid(cells) && m.valid(cells + length * 8 - 4) &&
    m.word(table + 4) === length && m.word(table + 0x24) === rows &&
    m.word(table + 0x28) === columns, 'Species table is unavailable.')
  return cells
}

/**
 * Configure a freshly restored selector. Pass twelve entries in seat × 3
 * order and a validator backed by the mounted game's catalog. Empty slots
 * may be null. Return the corresponding private addresses, or 0 for null.
 * The caller keeps these addresses inside the worker and restores the
 * original checkpoint before the next draft.
 */
export function setRoster(m, entries, isLegal, rivalFighters = []) {
  check(Array.isArray(entries) && entries.length === 12 && typeof isLegal === 'function',
    'Expected four parties of three slots.')
  const selector = inspectSelector(m)
  check(selector.ready && selector.enabled === 1 && selector.mapID === 1 &&
    m.word(0x80119660) === 2 && m.word(0x80119664) === 24, 'Restore the original selector first.')
  const protectedToys = new Set([selector.highlight])
  for (let i = 0; i < 4; i++) {
    check(!m.lock(i), 'A player already chose a toy.')
    protectedToys.add(m.word(m.player(i) + 0x28))
  }
  const originals = m.roster()
  check(originals.length >= 12 && originals.every(t =>
    m.word(t + 0x38) === (0x52420000 | m.species(t)) && m.word(t + 0x20) === LEVEL),
  'Restore a fresh roster before drafting again.')
  const toys = originals.filter(t => !protectedToys.has(t))
  check(toys.length >= 12, 'Too few idle toys.')
  const cells = propertyTable(m)
  const writes = new Map()
  const byRow = new Map()
  function normalize({ species, form = 0 }) {
    const row = propertyRow(species, form)
    if (byRow.has(row)) return byRow.get(row)
    check(Number.isInteger(row) && row > 0 && row < rows, 'Unknown stats for this form.')
    const fields = [0, 1, 14, 16].map(column => cells + ((row + 1) * columns + column) * 8)
    check(fields.every(field => m.word(field) === 0), 'Unexpected species stat type.')
    const stats = balancedStats(...fields.map(field => m.word(field + 4)))
    const { a, d, h, spd } = stats
    fields.forEach((field, j) => writes.set(field + 4, [a, d, h, spd][j]))
    byRow.set(row, stats)
    return stats
  }
  // Survival's native enemy generator reads the same table as player
  // attacks. Normalize its possible species even if nobody drafted them,
  // so that adding a Pikachu never makes opposing Pikachu stronger.
  for (const fighter of rivalFighters) normalize(fighter)
  const addresses = Array.from(entries, (entry, i) => {
    if (entry === null) return 0
    const { species, form = 0, first, second = 0 } = entry ?? {}
    check([species, form, first, second].every(Number.isInteger) &&
      species > 0 && species <= 495 && form >= 0 && form < 32 &&
      first > 0 && first <= 548 && second >= 0 && second <= 548 && first !== second &&
      isLegal({ species, form, first, second }), 'Invalid fighter or moves in slot ' + (i + 1) + '.')
    const { p, sex } = speciesRecord(m, species, form)
    const { ap, dp, hp, spd, power, offset } = normalize(entry)
    const toy = toys[i]
    const seed = seedFor(i, offset, m.word(toy + 0x48))
    const put = (at, values) => values.forEach((value, j) => writes.set(toy + at + j * 4, value))
    put(0x14, [sex, first, second, LEVEL, 0, 0, 0, 0, 0, seed])
    put(0x54, [hp, ap, dp, spd, power, LEVEL, hp, 0, 0, power])
    writes.set(toy + 0x10, p)
    return toy
  })
  check(addresses.some(Boolean), 'Choose a fighter first.')
  for (const [p, value] of writes) m.write(p, value)
  return addresses
}
