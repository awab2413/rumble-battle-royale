import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readSkin, tile } from '../skin.mjs'
import { moveNotes } from '../view.mjs'
import { readContent } from '../../game/content.mjs'
import { catalog } from '../../catalog/index.mjs'
import { allowedMove, loadoutIssue } from '../../battle/loadout.mjs'

test('the menu reader rejects an unknown texture instead of guessing at it', () => {
  assert.throws(() => tile(new Uint8Array(0)), /menu resources/)
  assert.throws(() => tile(new Uint8Array(128)), /menu resources/)
})

const { RUMBLE_WPSE_APP: app, RUMBLE_WPSE_DOL: dol } = process.env
test('the US title, picker, move list and player colors all come from local layouts', {
  skip: !app && 'requires RUMBLE_WPSE_APP',
}, () => {
  const { tiles, colors, fonts } = readSkin(readFileSync(app))
  assert.equal(Object.keys(colors).length, 17)
  assert.equal(colors.Electric, '#ffca00')
  assert.equal(colors.Water, '#72a6e4')
  for (const key of ['back', 'button', 'button_hover', 'frame_piispec', 'star', 'menu_arrow',
    ...[1, 2, 3, 4].flatMap(i => ['gauge_p' + i, 'frame_title_bk_' + i + 'p'])]) {
    const { pixels, width, height } = tiles[key]
    assert.equal(pixels.length, 4 * width * height)
    assert.ok(pixels.some((v, i) => v && i % 4 === 3))
  }
  for (const f of Object.values(fonts)) {
    for (const c of 'Pokémon 1234♂♀') assert.ok(f.glyphs[c]?.advance, c)
  }
})

test('all default teams are playable and all roster and move labels are typeset without fallback', {
  skip: !(app && dol) && 'requires RUMBLE_WPSE_APP and RUMBLE_WPSE_DOL',
}, () => {
  const archive = readFileSync(app), { fonts, colors } = readSkin(archive)
  const { fighters, moves } = catalog(readContent(archive), archive, readFileSync(dol))
  const table = new Map(moves.map(m => [m.id, m]))
  const text = new Set()
  for (const f of fighters) {
    assert.equal(loadoutIssue(f, table), '', f.name)
    for (const c of f.name + f.types.join('')) text.add(c)
    for (const type of f.types) assert.ok(colors[type], type)
  }
  for (const move of moves) {
    const notes = moveNotes(move)
    assert.ok(notes.length > 0 && notes.length <= 4, move.name)
    assert.ok(notes.every(line => line.length > 0 && line.length <= 25), move.name)
    if (move.description) assert.equal(notes.join(' '), move.description)
    for (const c of move.name + notes.join(' ') + move.type) text.add(c)
    assert.ok(colors[move.type], move.type)
  }
  assert.equal(moves.filter(m => allowedMove(m.id)).length, 363)
  assert.equal(fighters.flatMap(f => f.moves.filter(allowedMove)).length, 11376)
  for (const font of Object.values(fonts)) {
    assert.deepEqual([...text].filter(c => !font.glyphs[c]), [])
  }
})
