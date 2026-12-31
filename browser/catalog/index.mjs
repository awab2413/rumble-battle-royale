import { archive, bmg, lzh } from '../game/content.mjs'
import { check, executable, models, speciesData } from './resources.mjs'
import { learnset, moveRows, speciesRows } from './tables.mjs'

export { portraits, portrait } from './portraits.mjs'
export { openModels } from './mesh.mjs'

// Index of each species' first form label in the US Pokémon message table.
const labels = new Map([[412, 533], [413, 536], [421, 539], [422, 541], [423, 543],
  [492, 545], [479, 547], [487, 553]])
const title = name => name.toLowerCase().replace(/(^|[ -])\p{L}/gu, s => s.toUpperCase())
const rank = (value, thresholds) => thresholds.filter(t => value >= t).length

// Prefer a level-40 attack matching the fighter, then coverage from a
// different type. Favor attacks unique to an alternate form when possible.
function defaults({ ids, leveled }, props, types, moves, baseMoves) {
  const attack = id => moves.get(id).power > 0 && !/causes you to faint/i.test(moves.get(id).description)
  const pool = leveled.filter(m => m.level <= 40 && attack(m.id)).map(m => m.id)
  const candidates = pool.length ? pool : ids.filter(attack)
  if (!candidates.length) {
    // The fallback is the last property in PiiPropData. A species can have
    // no learned moves, or only defensive moves with no way to deal damage.
    const fallback = props[19]
    check(moves.get(fallback)?.power > 0, 'fallback move')
    if (!ids.includes(fallback)) ids.push(fallback)
    candidates.push(fallback)
  }
  const score = id => {
    const m = moves.get(id)
    return Number(types.includes(m.type)) * 1000 + m.stars * 100 + m.power
  }
  candidates.sort((a, b) => score(b) - score(a))
  const first = candidates[0]
  const coverage = candidates.filter(id => moves.get(id).type !== moves.get(first).type)
  let second = coverage.find(id => !baseMoves.includes(id)) ?? coverage[0] ??
    candidates.find(id => id !== first) ?? ids.find(id => id !== first) ?? 0
  // Don't make both buttons commit the toy to more than a second and
  // a half of animation. This pairs Body Slam with the quicker Pound.
  if (moves.get(first).cycleFrames > 90 && moves.get(second)?.cycleFrames > 90) {
    second = candidates.filter(id => moves.get(id).cycleFrames <= 90)
      .sort((a, b) => moves.get(a).cycleFrames - moves.get(b).cycleFrames)[0] ?? second
  }
  return { first, second }
}

export function catalog(content, appBytes, dol) {
  const messages = archive(lzh(archive(appBytes).get('en_US/msg.arc.cx')))
  const types = bmg(messages.get('pokemon_type.bmg')).slice(0, 18)
  const descriptions = bmg(messages.get('wazadesc.bmg'), 256)
  const records = moveRows(content.files.get('WazaDescData.pkc'), content.moves, types, descriptions)
  const properties = speciesRows(content.files.get('PiiPropData.pkc'), 0x28000211)
  const training = speciesRows(content.files.get('WazaTableData.pkc'), 0x28000214)
  const rom = executable(dol), row = speciesData(rom), available = models(appBytes)
  const offsets = rom.table(0x80361cc8, 508 * 2)
  const fighters = [], used = new Set()
  for (let species = 1; species <= 495; species++) {
    const count = offsets.getUint16(2 * (species + 1)) - offsets.getUint16(2 * species)
    let baseMoves = []
    for (let form = 0; form < count; form++) {
      const data = row(species, form)
      if (!available.has(data.model)) continue // names alone include missing generations
      const props = properties(species, form), values = training(species, form)
      check(props?.length === 20 && values && data.scale > 0, 'fighter properties')
      const kinds = [...new Set([types[data.primary], types[data.secondary]])]
      const label = count > 1 ? content.names[labels.get(species) + form] : ''
      check(kinds.every(Boolean) && content.names[species] && (count === 1 || label), 'fighter name')
      const formName = title(label)
      const name = title(content.names[species]) + (formName ? ' (' + formName + ')' : '')
      const learned = learnset(values, records)
      const suggested = defaults(learned, props, kinds, records, baseMoves)
      // P2's lead otherwise has Tackle and Bite, two very short attacks.
      // Give Eevee its own tutor move Swift to open from a distance.
      const first = species === 133 && learned.ids.includes(110) ? 110 : suggested.first
      const second = suggested.second
      if (form === 0) baseMoves = learned.ids
      const moves = learned.ids.sort((a, b) => records.get(a).name.localeCompare(records.get(b).name, 'en'))
      moves.forEach(id => used.add(id))
      const [attack, defense] = props, vitality = props[14], speed = props[16]
      check([attack, defense, vitality, speed].every(v => Number.isInteger(v) && v >= 1 && v <= 255),
        'fighter stats')
      fighters.push({
        species, form, name, formName, types: kinds, sex: data.sex, scale: data.scale, size: data.size,
        attack, defense, vitality, speed, attackStars: rank(attack, [1, 70, 100, 134, 153]),
        defenseStars: rank(defense, [1, 59, 83, 110, 130]),
        first, second, moves, icon: fighters.length,
      })
    }
  }
  check(fighters.length > 0, 'fighter archive')
  return { fighters, moves: [...records.values()].filter(m => used.has(m.id)) }
}

export function isLegal(catalog, toy) {
  if (!toy) return false
  const { species, form = 0, first, second = 0 } = toy
  const fighter = catalog.fighters.find(f => f.species === species && f.form === form)
  return !!fighter && fighter.moves.includes(first) &&
    (second === 0 || second !== first && fighter.moves.includes(second))
}
