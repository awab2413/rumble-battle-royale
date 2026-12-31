import { Battle, Phase, inspectSelector } from '../battle/index.mjs'
import { prepareTeams } from '../battle/teams.mjs'

// Both runtimes drive this loop from the original game's SamplePad counter.
// The runtime supplies its own clock, checkpoint storage and frame boundary.
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitForMenu(context, { send, advanceMenu }) {
  const { readSlot, samples } = context
  const deadline = performance.now() + 120000
  let previous, settled = null
  while (performance.now() < deadline) {
    const selector = inspectSelector(context)
    const { stage, count } = readSlot()
    const progress = selector.ready ? 'selector' : stage === 2 ? 'roster' : 'scripts'
    if (previous !== progress) {
      previous = progress
      send({ progress, count })
    }
    if (selector.ready && selector.enabled === 1) {
      if (settled === null) settled = samples()
      if (samples() - settled >= 70) return
    } else settled = null
    await advanceMenu()
  }
  throw Error('The multiplayer menu did not open.')
}

export async function startBattle(context, runtime) {
  const { teamMode, send, onControl, save, restore, pause, fastForward, nextFrame } = runtime
  const { pads, edges, samples, writePads, cadence } = context
  await waitForMenu(context, runtime)
  await save()
  const battle = new Battle({ ...context, teamMode })
  // Play immediately from a fresh file. The host can set this to Friends only.
  battle.cpus = 1
  const clear = () => { pads.fill(0); edges.fill(0); writePads(pads) }
  const bind = rematch => {
    clear()
    const check = battle.restore({ rematch })
    if (!check.installed || !check.abilities || check.gates !== 4 || check.roster < 12) {
      throw Error('The multiplayer menu is incompatible with these rules.')
    }
  }
  bind(false)
  let last = samples(), lastStatus = '', lastUpdate = 0, reset = false, draft = null
  // The custom line-up hides the original box, join and fade animations.
  // Give those transitions a higher ceiling, then restore normal speed
  // before the first visible frame of the ring or a cancelled selection.
  let fast = false
  function hurry(enabled) {
    if (!teamMode || enabled === fast) return
    fastForward(enabled)
    fast = enabled
  }
  const publish = () => {
    const status = battle.status()
    const key = JSON.stringify(status)
    if (lastStatus !== key) {
      lastStatus = key
      send({ status })
    }
    lastUpdate = performance.now()
  }
  publish()
  onControl(({ action, row, dir, mask, mode, match }) => {
    if (action === 'cadence') cadence.setMode(mode)
    if (teamMode && action === 'continue' && battle.resultFrames >= 45) battle.acceptFrames = 7
    if (teamMode && action === 'teams' && battle.phase === Phase.Setup && !draft) draft = match
    if (action === 'setup' && (battle.phase !== Phase.Setup || draft)) {
      draft = null
      reset = true
    }
    if (action === 'guests') battle.setGuests(mask)
    if (!teamMode && action === 'configure') battle.configure(row, dir)
    if (!teamMode && action === 'choose') battle.choose()
    publish()
  })

  function takeInput() {
    const raw = pads.map((held, i) => held | edges[i])
    edges.fill(0)
    return raw
  }
  let paused = false
  function setPaused(value) {
    if (!pause(value)) return
    paused = value
    last = samples()
  }

  // Both runtimes use the game's SamplePad counter to advance rules.
  // Neither the display refresh rate nor incoming packets set the clock.
  for (;;) {
    // Each player has a separate menu canvas during the draft. Only quick
    // mode guests need frames from the native selector at this point.
    const idle = !reset && battle.phase === Phase.Setup && (teamMode || !battle.guests)
    if (idle !== paused) setPaused(idle)
    if (paused) {
      if (draft) {
        try {
          clear()
          prepareTeams(battle, draft, context.collection)
          hurry(true)
        } catch (error) {
          send({ declined: error.message })
          reset = true
        }
        draft = null
      } else if (!teamMode) battle.step(takeInput())
      if (battle.phase !== Phase.Setup || performance.now() - lastUpdate > 35) publish()
      await delay(16)
      continue
    }
    const signal = runtime.signal()
    const current = samples()
    if (reset || battle.recover || battle.returning()) {
      hurry(false)
      const rematch = !reset && !battle.draft
      if (battle.recover) send({ declined: battle.recover })
      reset = false
      clear()
      cadence.setScene('')
      send({ progress: 'return' })
      const loaded = await restore()
      const selector = inspectSelector(context)
      if (!loaded || !selector.ready || selector.enabled !== 1) {
        throw Error('Could not return to the original multiplayer menu.')
      }
      bind(rematch)
      lastStatus = ''
      last = samples()
      publish()
    } else if (current !== last) {
      last = current
      const before = battle.phase
      writePads(battle.step(takeInput()))
      if (fast && (battle.phase === Phase.Ring || battle.phase === Phase.Setup)) hurry(false)
      cadence.setScene(battle.phase === Phase.Select ? 'selector' :
        battle.phase === Phase.Ring ? 'arena' : battle.phase === Phase.Entry && battle.draft ? 'loading' : '', battle.draft?.rivals)
      if (before !== battle.phase || performance.now() - lastUpdate > (battle.phase === Phase.Ring ? 50 : 30)) publish()
    }
    await nextFrame(signal, battle.phase)
  }
}
