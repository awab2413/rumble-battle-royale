import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { archive } from '../../game/content.mjs'
import { readEffects } from '../index.mjs'

test('rejects missing or invalid menu assets without producing replacement sounds', () => {
  assert.throws(() => readEffects(new Uint8Array(32)), /game content/)
})

const app = process.env.RUMBLE_WPSE_APP
const local = { skip: !app && 'requires RUMBLE_WPSE_APP' }

test('the US menu has three independent, short, non-silent mono buffers', local, () => {
  const bytes = readFileSync(app)
  const effects = readEffects(bytes)
  assert.deepEqual(Object.keys(effects), ['accept', 'cursor', 'cancel'])
  for (const [key, hz, length] of [
    ['accept', 22050, 29440], ['cursor', 33075, 18379], ['cancel', 16000, 5294],
  ]) {
    const { rate, samples } = effects[key]
    assert.equal(rate, hz)
    assert.equal(samples.length, length)
    assert.ok(samples instanceof Float32Array)
    assert.equal(samples.buffer.byteLength, samples.length * 4)
    assert.ok(samples.length / rate < 1.5)
    assert.ok(samples.every(value => Number.isFinite(value) && Math.abs(value) <= 1))
    assert.ok(samples.some(value => Math.abs(value) > 0.05))
  }
  const buffers = Object.values(effects).map(effect => effect.samples.buffer)
  const transferred = structuredClone(effects, { transfer: buffers })
  assert.equal(transferred.cursor.samples.length, 18379)
  assert.ok(bytes.length > 0)
})

test('refuses a renamed, non-wave or looping sound in the US archive', local, () => {
  const bytes = readFileSync(app)
  const sound = archive(bytes).get('sound/waza_p.brsar')
  const u = offset => sound.readUInt32BE(offset)
  const info = u(24) + 8
  const soundTable = info + u(info + 4)
  const accept = info + u(soundTable + 8 + 9 * 8)
  const target = sound.indexOf('SE_BUTTON_SELECT\0')
  assert.ok(target >= 0)
  // Loop flag in the US v1 RWAV for the accept sound.
  const loop = 0x48f20 + 0x28 + 1
  assert.equal(sound.toString('ascii', 0x48f20, 0x48f24), 'RWAV')
  for (const offset of [target, accept + 22, loop]) {
    sound[offset] ^= 1
    assert.throws(() => readEffects(bytes), /menu sound data/)
    sound[offset] ^= 1
  }
})
