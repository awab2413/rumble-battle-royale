import { Painter, gold } from './paint.mjs'
import { CAPACITY, GUARD_FRAMES, GUARD_CYCLE } from '../battle/abilities.mjs'

const white = '#fff'
const cyan = '#93eeff'
const align = 'left'

// Only the original seat plates and the two move names need a backdrop.
// Keep the rest transparent on widescreen displays.
export function battleGauges(target, graphics, waveCanvas) {
  const wave = new Painter(waveCanvas, graphics, { alpha: true, height: 36 })
  function objective({ wave: number, boss, hp, maxHp, between, final }) {
    wave.c.clearRect(0, 0, 640, 36)
    if (final && hp) {
      wave.rect(205, 4, 230, 28, '#030609c4')
      wave.frame('title', 202, 1, 236, 34)
      wave.text(boss, 247, 18, 19, { max: 68, color: gold, font: 'title' })
      wave.rect(288, 11, 137, 14, '#010405')
      wave.tile('gauge_red', 290, 13, 133, 10)
      wave.tile('gauge_green', 290, 13, 133 * hp / maxHp, 10)
    } else {
      const label = final ? 'Finish the rivals!' : between ? 'Wave ' + number + ' clear!' : 'Wave ' + number + ' / 3'
      const width = final ? 156 : 120
      wave.rect(323 - width / 2, 4, width - 6, 28, '#030609c4')
      wave.frame('title', 320 - width / 2, 1, width, 34)
      wave.text(label, 320, 18, 19, { font: 'title', max: width - 19, color: between || final ? gold : white })
    }
  }
  const p = new Painter(target, graphics, { alpha: true, height: 44 })
  const blue = p.c.createLinearGradient(0, 18, 0, 25)
  blue.addColorStop(0, '#056bf5')
  blue.addColorStop(.42, '#9ffaff')
  blue.addColorStop(1, '#0077dc')

  function bar(x, y, text, fraction, fill, color = white) {
    const w = 54 * Math.max(0, Math.min(1, fraction))
    p.text(text, x, y, 12.8, { align, max: 48, color })
    p.rect(x + 51, y - 4, 56, 8, '#030607')
    p.rect(x + 52, y - 3, 54, 6, '#4e555c')
    if (w > 0 && fill === 'green') p.tile('gauge_green', x + 52, y - 3, w, 6)
    else if (w > 0) p.rect(x + 52, y - 3, w, 6, fill)
  }

  function drawPlayer(player, i, x, lives) {
    const { activeToy, alive, left, shield, cooldown, sprinting, locked, energy } = player
    p.tile('frame_title_bk_' + (i + 1) + 'p', x, 1, 156, 42)
    p.rect(x + 37, 1, 119, 42, '#0008')
    p.seat(i, x + 19, 17, 27)
    const mark = 19 - (lives - 1) * 5
    for (let n = 0; n < lives; n++) {
      p.rect(x + mark - 4 + 10 * n, 31, 8, 8, '#091318')
      p.rect(x + mark - 3 + 10 * n, 32, 6, 6, n < left ? white : '#4a5360')
    }
    const label = activeToy?.name || player.picks[0]?.name || player.label
    if (!left || !alive) {
      p.text(left ? 'Next Pokémon' : 'Out', x + 96, 22, 20, { color: left ? gold : white, font: 'title' })
      return
    }
    p.text(label, x + 43, 8, 13, { align, max: player.cpu ? 76 : 106, color: player.swapping ? gold : white })
    if (player.cpu) p.text('CPU', x + 149, 8, 12, { align: 'right', color: gold })
    const cue = player.guard
    const guard = cue?.title ?? (shield ? 'Protect!' : cooldown ? 'Guard ' + Math.ceil(cooldown / 60) : 'Guard')
    const fill = cue?.open ? '#f04d2b' : (cue?.gold ?? !!shield) ? gold : blue
    bar(x + 43, 21, guard, cue?.fraction ?? (shield ? shield / GUARD_FRAMES : 1 - cooldown / GUARD_CYCLE),
      fill, cue?.open ? '#ff9072' : cue?.gold ? gold : cyan)
    bar(x + 43, 34, locked ? 'Refill' : 'Sprint', energy / CAPACITY, locked ? '#f04d2b' : sprinting ? gold : 'green')
  }

  return state => {
    if (state.coop && state.active) objective(state.coop)
    p.c.clearRect(0, 0, 640, 44)
    const ids = [0, 1, 2, 3].filter(i => state.joined & (1 << i))
    const first = 320 - ids.length * 80
    ids.forEach((i, n) => drawPlayer(state.players[i], i, first + n * 160 + 2, state.lives))
    if (ids.length <= 2) {
      const toy = state.players[0].activeToy
      if (toy) for (const n of [0, 1]) {
        const x = n ? 640 - first + 4 : first - 154
        p.rect(x + 3, 6, 144, 32, '#030609ac')
        p.frame('title', x, 3, 150, 38)
        p.tile('btn_wiiremote_' + (2 - n), x + 8, 11, 22, 22)
        p.text(toy.moves[n] || '-----', x + 87, 22, 17, { max: 107 })
      }
    }
  }
}
