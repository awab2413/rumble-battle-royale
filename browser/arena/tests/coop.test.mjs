import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Memory } from '../../battle/memory.mjs'
import { patchScripts, readContent } from '../../game/content.mjs'
import { ARENAS, configureArena } from '../index.mjs'
import { BOSSES, CoopClock, firstWave, configureCoop } from '../coop.mjs'
import { GET, INT, JUMP, NATIVE, word } from '../pkc.mjs'

test('each player adds two rivals per wave within both native spawn lists', () => {
  assert.deepEqual([1, 2, 3, 4].map(firstWave), [4, 6, 8, 10])
  for (const bad of [0, 1.5, 5, '2', null]) assert.throws(() => firstWave(bad), RangeError)
})

function match() {
  const scene = 0x100, world = 0x200, node = 0x300, actor = 0x400, toy = 0x600
  const id = ARENAS[0].id
  const cells = new Map([
    [scene + 12, 0x50], [0x50, id], [scene + 0x40, world], [world + 0x58, node],
    [node, 256], [node + 8, actor], [actor, 0x803a16d0], [actor + 0x14, 1], [actor + 0xfc, toy],
    [toy + 0x54, 300], [toy + 0x6c, 200],
  ])
  let species = 12, playing = true
  const mem = {
    word: p => cells.get(p) ?? 0, arena: () => true, valid: Boolean, map: () => scene,
    playing: () => playing, float: () => 0, species: () => species, power: () => 700,
  }
  const clock = new CoopClock(mem, { id, rivals: 6, boss: 150, guards: 0 })
  function tick(hp, frames = 3600, step = -1, active = true, boss = false) {
    species = boss ? 150 : 12
    playing = active
    cells.set(scene + 0x24, frames)
    cells.set(scene + 0x28, step)
    cells.set(world + 0x64, hp === null ? 0 : node)
    cells.set(toy + 0x6c, hp)
    clock.step()
    return clock.progress()
  }
  return { clock, tick }
}

test('a KO animation, an empty arena and the paused boss camera are distinct', () => {
  const { clock, tick } = match()
  assert.equal(clock.status(), null)
  tick(null, 0, 0, false)
  assert.equal(clock.stopped, false)
  for (let wave = 1; wave <= 3; wave++) {
    assert.equal(tick(200).wave, wave)
    assert.equal(tick(0).between, false)
    assert.equal(tick(null).between, true)
    assert.equal(tick(null).wave, wave)
  }
  assert.deepEqual(tick(300, 3600, -1, false, true), {
    wave: 4, remaining: 1, hp: 300, maxHp: 300, between: false, boss: 'Mewtwo', final: true,
  })
  assert.equal(clock.stopped, false)
  assert.equal(tick(47, 828, -1, true, true).hp, 47)
  tick(null, 0)
  tick(null, 0, 0, false)
  assert.equal(clock.stopped, true)
  assert.deepEqual(clock.result(2), {
    winner: 0, cleared: true, timed: false, wave: 4, rivals: 0, defeated: 25, total: 25,
  })
  assert.equal(clock.result(0).cleared, false)
})

test('team elimination and running out of time both end the run without a PvP winner', () => {
  for (const frames of [0, 834]) {
    const { clock, tick } = match()
    tick(80)
    tick(80, frames, 0, false)
    assert.deepEqual(clock.result(frames ? 0 : 2), {
      winner: 0, cleared: false, timed: !frames, wave: 1, rivals: 1, defeated: 5, total: 25,
    })
  }
})

// Optional fixture. The game, scripts and temporary checkpoint never leave RAM.
const app = process.env.RUMBLE_WPSE_APP
test('all arenas support all four bosses, restore native ally filters and keep PvP intact after reload',
  { skip: !app && 'requires RUMBLE_WPSE_APP' }, () => {
    const content = readContent(readFileSync(app))
    const oracle = fileURLToPath(new URL('../../game/tests/native.py', import.meta.url))
    const changes = JSON.parse(execFileSync('python3', ['-B', oracle]))
    const mem2 = new Uint8Array(new SharedArrayBuffer(0x4000000))
    const mem = new Memory({ mem1: new Uint8Array(0x1800000), mem2 })
    const live = mem2.subarray(0x1b27d80, 0x1b27d80 + content.scripts.length)
    live.set(content.scripts)
    const scripts = patchScripts(mem2, content, { ...changes, CEnemyPii: [], CEvent_guest_appear: [] })
    const saved = Buffer.from(live)
    const get = (name, pc) => mem.word(word(scripts[name], pc))
    const ally = [['CPlayerPii', 0x2b5c], ['CPlayerPii', 0x31cd], ['CWaza', 0x131c], ['CWaza', 0x15cc]]
    for (const { map } of ARENAS) for (const [i, { species: boss }] of BOSSES.entries()) {
      const rivals = firstWave(i + 1)
      const rules = configureCoop(mem, scripts, { map, rivals, boss }, i + 1)
      const stage = 'battle_0' + map
      assert.equal(rules.guards, map === 4 ? 3 : map === 6 ? 2 : 0)
      assert.equal(get(stage, 0x1232), JUMP(0x1c08))
      assert.equal(get(stage, 0x1c42), INT(boss))
      assert.equal(get(stage, 0x1273), INT(rivals / 2))
      assert.equal(get(stage, 0x1275), INT(rivals / 2))
      assert.equal(get(stage, 0x1c86), NATIVE(0x26a))
      for (const [name, pc] of ally) {
        const original = Buffer.from(content.files.get(name + '.pkc')).readUInt32BE(word(0, pc))
        assert.equal(get(name, pc), original)
      }
      assert.equal(get('CPlayerPii', 0x38ec), JUMP(0x359))
      live.set(saved)
      configureArena(mem, scripts, { map, rivals: 0 })
      assert.equal(get(stage, 0x1232), GET(0x10002))
      assert.equal(get('CPlayerPii', 0x2b5c), JUMP(0x346))
      live.set(saved)
    }
    for (const [name, pc] of [...ally, ['battle_02', 0x1c64], ['CEvent_guest_appear', 0x9d3], ['CEnemyPii', 0xcd3]]) {
      mem.write(word(scripts[name], pc), 0x12345678)
      const corrupt = Buffer.from(live)
      assert.throws(() => configureCoop(mem, scripts, { map: 2, rivals: 4, boss: 150 }, 1), /Unexpected US/)
      assert.ok(corrupt.equals(live))
      live.set(saved)
    }
  })
