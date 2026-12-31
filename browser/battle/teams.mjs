// Commit all four drafts while Wii simulation is stopped at the clean selector
// checkpoint. After this, join and confirm the actual in-game menus with pads.
import { setRoster } from '../bootstrap/roster.mjs'
import { configureArena, rivalPools } from '../arena/index.mjs'
import { BOSSES, configureCoop, firstWave } from '../arena/coop.mjs'
import { isLegal } from '../catalog/index.mjs'
import { loadoutIssue } from './loadout.mjs'

export function validateTeams({ lives, parties, cpuMask, rivals, map, coop = false, boss }, guests, catalog) {
  const humans = 1 + [2, 4, 8].filter(seat => seat & guests).length
  if (typeof coop !== 'boolean' || (coop && (cpuMask !== 0 || rivals !== firstWave(humans) ||
      !BOSSES.some(item => item.species === boss))) || (!coop && boss !== undefined)) {
    throw Error('Invalid co-op rules.')
  }
  if (![1, 2, 3].includes(lives) || !Array.isArray(parties) || parties.length !== 4 ||
      !Number.isInteger(cpuMask) || cpuMask < 0 || cpuMask > 14 || (cpuMask & (1 | guests)) ||
      (!coop && ![0, 8, 12, 19].includes(rivals)) || ![2, 4, 6, 8].includes(map)) {
    throw Error('Invalid battle rules.')
  }
  const playing = 1 | guests | cpuMask
  if (playing === 1 && !rivals) throw Error('Invite a friend or add a CPU.')
  const entries = Array(12).fill(null)
  const moves = new Map(catalog.moves.map(m => [m.id, m]))
  for (let i = 0; i < 4; i++) {
    const team = parties[i]
    if (!Array.isArray(team) || team.length !== (playing & (1 << i) ? lives : 0)) {
      throw Error('The players changed. Check the teams and try again.')
    }
    if (new Set(team.map(t => t?.species)).size !== team.length) {
      throw Error('Pick different Pokémon for your team.')
    }
    team.forEach((toy, slot) => {
      if (!isLegal(catalog, toy)) throw Error('This Pokémon cannot use those moves.')
      const issue = loadoutIssue(toy, moves)
      if (issue) throw Error(issue)
      entries[3 * i + slot] = toy
    })
  }
  return { playing, entries }
}

export function prepareTeams(battle, match, catalog) {
  const { playing, entries } = validateTeams(match, battle.guests, catalog)
  const arena = match.coop ?
    configureCoop(battle.mem, battle.scripts, match, match.parties.filter(p => p.length).length) :
    configureArena(battle.mem, battle.scripts, match.rivals ? { ...match, pools: rivalPools() } : match)
  const addresses = setRoster(battle.mem, entries, toy => isLegal(catalog, toy),
    match.rivals ? catalog.fighters : [])
  const { lives, cpuMask } = match
  const teams = match.parties.map((party, i) => addresses.slice(3 * i, 3 * i + party.length))
  battle.lives = lives
  battle.cpus = teams.filter((_, i) => cpuMask & (1 << i)).length
  if (!battle.choose() || battle.mask !== cpuMask) throw Error('The CPU seats changed.')
  if (cpuMask && !match.rivals) battle.bots.useDraftMoves(catalog.moves)
  battle.picks = teams
  battle.draft = { ...arena, playing, guests: battle.guests, attempts: [0, 0, 0, 0] }
}

// Use the menu's own acceptance path so that its reference counts, player
// boxes and model loads match the original game. Do not manufacture locks.
export function confirmTeams(battle, out) {
  const { draft, mem, selector, picks } = battle
  if (battle.frameNo > 440) {
    battle.recover = 'A Pokémon could not enter. Choose your team again.'
    return
  }
  if (battle.frameNo < 5) return
  let ready = true
  for (let i = 0; i < 4; i++) {
    if (!(draft.playing & (1 << i))) continue
    const lead = picks[i][0]
    if (mem.enabled(i) && mem.lock(i) === lead) continue
    ready = false
    const t = draft.attempts[i]++
    if (!mem.enabled(i)) {
      if (t % 28 < 4) out[i] = 256
    } else if (mem.lock(i)) {
      if (t % 24 < 3) out[i] = 512
    } else {
      selector.setLead(i, lead)
      const current = selector.highlighted(i)
      if (current === lead) {
        if (t % 12 < 4) out[i] = 256
      } else if (current && t % 12 === 5) out[i] = selector.aim(i, lead)
    }
  }
  if (ready) battle.confirmParties()
}
