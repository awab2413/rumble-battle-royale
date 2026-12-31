// These original moves can bypass the HP budget in the US game. Four set
// damage equal to remaining HP. Perish Song and Destiny Bond use other KO
// paths. Keep the training table intact and apply a rule to drafted teams.
const instantKO = new Set([519, 520, 521, 522, 523, 542])
// Native Protect and Detect confer a longer, independent guard, including
// while attacking. All custom teams get the dedicated timed guard instead.
const nativeGuard = new Set([517, 518])
// The hostile-player patch leaves no allied target for Aromatherapy,
// Heal Bell, Acupressure or Helping Hand. Other team buffs also affect
// their user and remain useful in a free-for-all.
const allyOnly = new Set([469, 470, 526, 527])
// The Wii can award a win between Selfdestruct or Explosion hitting the
// last opponent and the user fainting. Neither is fair on the last life.
const selfKO = new Set([405, 406])
const FALSE_SWIPE = 210 // Leaves the target at one HP.

export function moveIssue(id) {
  if (instantKO.has(id)) return 'One-hit KO moves are off.'
  if (selfKO.has(id)) return 'Self-KO moves are off.'
  if (nativeGuard.has(id)) return 'Use the Guard button to protect yourself.'
  if (allyOnly.has(id)) return 'This move needs an ally.'
  return ''
}

export const allowedMove = id => !moveIssue(id)
export function canAttack(toy, moves) {
  return [toy.first, toy.second].some(id => allowedMove(id) && id !== FALSE_SWIPE && moves.get(id)?.power > 0)
}

export function loadoutIssue(toy, moves) {
  const issue = moveIssue(toy.first) || moveIssue(toy.second)
  if (issue) return issue
  if (!canAttack(toy, moves)) return 'Pick an attack that can finish a battle.'
  return ''
}
