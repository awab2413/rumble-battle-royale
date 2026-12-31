// Optional, requires a local C++17 compiler. Run from any directory with
// node browser/battle/tests/native-parity.mjs
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Phase } from '../index.mjs'
import { fixture } from './fixture.mjs'

function nativeRun() {
  const tests = fileURLToPath(new URL('.', import.meta.url))
  const accelerator = fileURLToPath(new URL('../../../accelerator/', import.meta.url))
  const temp = mkdtempSync(join(tests, '.parity-'))
  const executable = join(temp, 'parity')
  const stub = join(temp, 'names.h')
  try {
    // rules.h includes the player's generated names. No text is needed here.
    writeFileSync(stub, 'const char *monNames[] = {"?"}, *moves[] = {"-"};\n')
    execFileSync(process.env.CXX || 'c++', [
      '-std=c++17', '-O2', '-I', temp, '-I', accelerator,
      join(tests, 'native-parity.cpp'), '-o', executable
    ])
    const env = { ...process.env }
    delete env.RUMBLE_STATUS
    return execFileSync(executable, { encoding: 'utf8', env, stdio: 'pipe' })
      .trim().split('\n').map(line => line.split(' ').map(Number))
  } finally {
    if (existsSync(executable)) unlinkSync(executable)
    if (existsSync(stub)) unlinkSync(stub)
    rmdirSync(temp)
  }
}

const [patches, ...frames] = nativeRun()
const { m, w, battle: b, gates, code, id, map, spawn, toy } = fixture({ shared: true })
b.restore()
const webPatches = [m.word(0x80097e8c)]
for (let i = 0; i < 9; i++) webPatches.push(m.word(0x801b1920 + i * 4))
for (let pc = 0x366; pc < 0x3ce; pc++) webPatches.push(m.word(code + pc * 4))
for (const pc of [0x31b0, 0x37fe, 0x295a]) webPatches.push(m.word(code + pc * 4))
assert.deepEqual(webPatches, patches)

b.cpus = 3
b.lives = 3
b.choose()
b.phase = Phase.Ring
b.joined = 15
w(id, 0x702)
const active = [0, 1, 2, 3]
for (let i = 0; i < 4; i++) {
  b.party.set(i, toy(4 + i), toy(8 + i))
  b.wasBench[i] = 2
}
assert.equal(frames.length, 2000)
for (let frame = 0; frame < frames.length; frame++) {
  w(map + 0x18, frame % 400 < 13 ? 1 << 24 : 0)
  const input = 4 | 1024 | (frame % 360 < 4 ? 2048 : 0) | (frame % 32 < 16 ? 768 : 0)
  for (let i = 0; i < 4; i++) {
    const t = frame - i * 19
    if (t === 360 || t === 1160) active[i] += 4
    const ppd = toy(active[i])
    const x = ((frame * (i + 1) + i * 11) % 97 - 48) / 16
    const z = ((frame * (i + 4) + i * 29) % 101 - 50) / 16
    const pending = m.lock(i)
    spawn(i, ppd, x, z)
    if (pending && ppd !== pending) w(m.player(i) + 0x30, pending, m.word(pending + 4))
    const ko = (t >= 300 && t < 360) || (t >= 1100 && t < 1160) || t >= 1900
    w(ppd + 0x6c, ko ? 0 : 500 - Math.floor((frame + i * 27) / 7) % 300)
  }
  const pads = b.step([input])
  const observed = [m.word(gates[0])]
  for (let i = 0; i < 4; i++) {
    const s = b.abilities.state[i]
    observed.push(pads[i], s.shield, s.cooldown, s.energy, Number(s.locked), Number(s.sprinting),
      b.bots.brain[i].target, b.party.bench[i], b.party.delay[i], b.swapping[i], m.lock(i))
  }
  assert.deepEqual(observed, frames[frame], 'Native and browser state diverged at frame ' + frame)
}
console.log(`PASS: ${patches.length} hook and script words, ${frames.length} four-player frames matched the native headers.`)
