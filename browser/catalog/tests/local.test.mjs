import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readContent } from '../../game/content.mjs'
import { catalog, isLegal, openModels, portrait, portraits } from '../index.mjs'
import { brres, textureLibrary } from '../brres.mjs'
import { models } from '../resources.mjs'
import { pose } from '../motion.mjs'
import { idlePortrait } from '../portraits.mjs'

const app = process.env.RUMBLE_WPSE_APP
const image = process.env.RUMBLE_WPSE_DOL
const skip = !(app && image) && 'requires RUMBLE_WPSE_APP and RUMBLE_WPSE_DOL'
test('US v1 fighter catalog and portraits', { skip }, async t => {
  const bytes = readFileSync(app), dol = readFileSync(image)
  const content = readContent(bytes)
  const book = catalog(content, bytes, dol)
  const { fighters, moves } = book
  const byId = new Map(moves.map(m => [m.id, m]))

  await t.test('every supported form has usable stats and legal defaults', () => {
    assert.equal(fighters.length, 271)
    assert.equal(new Set(fighters.map(f => f.species)).size, 257)
    assert.equal(new Set(fighters.map(f => f.name)).size, fighters.length)
    assert.equal(fighters.filter(f => !f.second).length, 1)
    assert.equal(moves.length, 377)
    assert.equal(byId.size, moves.length)
    assert.equal(new Set(fighters.flatMap(f => f.moves)).size, moves.length)
    const pair = n => {
      const f = fighters.find(f => f.species === n)
      return [f.first, f.second].map(id => byId.get(id).name)
    }
    assert.deepEqual(pair(133), ['Swift', 'Bite'])
    for (const n of [39, 40]) assert.deepEqual(pair(n), ['Body Slam', 'Pound'])
    for (const [i, f] of fighters.entries()) {
      assert.equal(f.icon, i)
      assert.ok(isLegal(book, f))
      assert.ok(byId.get(f.first).power > 0)
      assert.ok(!f.second || Math.min(byId.get(f.first).cycleFrames, byId.get(f.second).cycleFrames) <= 90)
      assert.equal(f.moves.length, new Set(f.moves).size)
      assert.ok(f.types.length >= 1 && f.types.length <= 2)
      assert.ok(f.scale > 0 && f.size >= 0 && f.size <= 3)
      assert.ok(f.sex >= 0 && f.sex <= 2)
      assert.ok([f.attack, f.defense, f.speed, f.vitality].every(v => v > 0 && v <= 255))
      assert.ok(f.attackStars >= 1 && f.attackStars <= 5 && f.defenseStars >= 1 && f.defenseStars <= 5)
      if (f.form) {
        const base = fighters.find(b => b.species === f.species && !b.form)
        const unique = f.moves.filter(id => !base.moves.includes(id))
        if (unique.length === 1) assert.ok([f.first, f.second].includes(unique[0]))
      }
      for (const first of f.moves) {
        assert.ok(byId.has(first))
        assert.ok(isLegal(book, { species: f.species, form: f.form, first }))
      }
    }
    assert.equal(fighters.reduce((n, f) => n + f.moves.length, 0), 11829)
    for (const move of moves) {
      assert.equal(content.moves[move.id], move.name)
      assert.ok(move.type && move.stars >= 0 && move.stars <= 5 && move.power >= 0)
      assert.doesNotMatch(move.description, /\p{C}/u)
    }
  })

  await t.test('all shared textures and fighter geometry decode', () => {
    const library = models(bytes).get('textures_1-151_387-492.brres')
    const texture = textureLibrary(library)
    const names = brres(library).group('Textures')
    assert.equal(names.size, 1566)
    for (const name of names.keys()) {
      const { pixels, width, height } = texture(name)
      assert.equal(pixels.length, width * height)
    }
    const read = openModels(bytes, dol)
    for (const fighter of fighters) {
      const model = read(fighter)
      const { parts, camera, motion } = model
      assert.ok(parts.length && Number.isFinite(camera.angle))
      assert.ok(motion.frames > 0 && motion.rate > 0)
      const start = pose(model, 0), moving = pose(model, motion.frames / 4)
      assert.ok(start.some((part, i) =>
        part.vertices.some((value, j) => Math.abs(value - moving[i].vertices[j]) > 1e-5)))
      for (const { vertices, indices } of parts) {
        assert.equal(indices.length % 3, 0)
        assert.ok(vertices.every(Number.isFinite))
        assert.ok(indices.every(index => index < vertices.length / 8))
      }
    }
    assert.throws(() => read({ species: 152 }), /fighter model/)
    assert.throws(() => read({ species: 1, form: 31 }), /species record/)
  })

  await t.test('each portrait is visible, uncropped and mapped to the correct tile', () => {
    const { pixels, width, height, size, columns } = portraits(bytes, fighters.toReversed(), dol)
    assert.deepEqual([width, height, size, columns], [1536, 1632, 96, 16])
    assert.equal(pixels.length, width * height * 4)
    const read = openModels(bytes, dol)
    for (const f of fighters) {
      const start = size * (f.icon % columns + Math.floor(f.icon / columns) * width)
      const expected = f.icon % 31 === 0 ? portrait(read(f)).pixels : null
      let visible = 0
      for (let y = 0; y < size; y++) {
        const row = 4 * (start + y * width)
        if (expected) assert.deepEqual(pixels.subarray(row, row + 4 * size),
          expected.subarray(y * size * 4, (y + 1) * size * 4))
        for (let x = 0; x < size; x++) {
          if (!pixels[row + x * 4 + 3]) continue
          visible++
          assert.ok(x > 0 && y > 0 && x < size - 1 && y < size - 1)
        }
      }
      assert.ok(visible > size * size * 0.08, 'empty or tiny portrait ' + f.icon)
    }
    assert.throws(() => portraits(bytes, [fighters[0], fighters[0]], dol), /portrait index/)
  })

  await t.test('party cameras and full orbits keep every idle animation in frame', () => {
    const read = openModels(bytes, dol)
    for (const fighter of fighters) {
      const model = read(fighter)
      const duration = model.motion.frames * 1000 / (60 * model.motion.rate)
      for (let i = 0; i < 12; i++) {
        const angle = model.camera.angle + i * 30
        const ms = duration * (i + 0.5) / 12
        const standing = idlePortrait(model, 32, ms)
        assert.ok(standing.span >= 1 && standing.span <= 2.4)
        if (fighter.species === 6) assert.ok(standing.span > 1.5, 'allow room to spread wings')
        for (const { pixels, size } of [standing, portrait(model, 32, angle, ms)]) {
          let visible = 0
          for (let i = 3; i < pixels.length; i += 4) {
            if (!pixels[i]) continue
            const x = (i >> 2) % size, y = Math.floor((i >> 2) / size)
            assert.ok(x > 0 && y > 0 && x < size - 1 && y < size - 1, fighter.name)
            visible++
          }
          assert.ok(visible > size * size * 0.05)
        }
      }
    }
  })
})
