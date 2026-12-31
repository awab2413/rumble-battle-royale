import { archive } from '../game/content.mjs'

// CUIMenuSoundCallback, US v1. Accept only the three named, non-looping
// button effects. Their sound IDs, wave indexes and lengths are distinct.
const buttons = [
  ['accept', 9, 'SE_BUTTON_SELECT', 9, 29440],
  ['cursor', 84, 'SE_CURSOR_MOVE', 2, 18379],
  ['cancel', 90, 'SE_CANCEL', 59, 5294],
]

function check(condition) {
  if (!condition) throw Error('Unexpected US menu sound data.')
}

// One DSP ADPCM frame holds a predictor/scale byte and 14 signed nibbles.
// Keep the Wii's original signed sample history, rounding and saturation.
function decode(view, start, params, count, volume) {
  const samples = new Float32Array(count)
  let last = view.getInt16(params + 36), prior = view.getInt16(params + 38)
  check(view.getUint16(params + 34) === view.getUint8(start))
  for (let i = 0; i < count; start += 8) {
    const header = view.getUint8(start)
    check(header < 128 && (header & 15) <= 12)
    const predictor = params + 4 * (header >>> 4)
    const a = view.getInt16(predictor), b = view.getInt16(predictor + 2)
    const scale = 1 << (header & 15)
    for (let j = 0; j < 14 && i < count; j++) {
      const byte = view.getUint8(start + 1 + (j >>> 1))
      const nibble = j & 1 ? byte & 15 : byte >>> 4
      const delta = ((nibble ^ 8) - 8) * scale
      const sample = delta + Math.floor((a * last + b * prior + 1024) / 2048)
      prior = last
      last = Math.min(32767, Math.max(-32768, sample))
      samples[i++] = last * volume / 32768
    }
  }
  return samples
}

// Input is the player's mounted 00000005.app. Only the three small decoded
// arrays escape this function, ready for Web Audio or worker transfer.
export function readEffects(appBytes) {
  const b = archive(appBytes).get('sound/waza_p.brsar')
  check(b)
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const u32 = p => view.getUint32(p)
  const tag = (p, s) => check([...s].every((c, i) => b[p + i] === c.charCodeAt(0)))
  const ref = (p, base) => {
    check(b[p] === 1)
    return base + u32(p + 4)
  }
  const at = (table, i, base) => {
    check(i < u32(table))
    return ref(table + 4 + 8 * i, base)
  }
  tag(0, 'RSAR')
  check(u32(4) === 0xfeff0104 && u32(8) === b.length)
  const symbols = u32(16) + 8, info = u32(24) + 8
  tag(symbols - 8, 'SYMB')
  tag(info - 8, 'INFO')
  const strings = symbols + u32(symbols)
  const sounds = ref(info, info)

  // The US menu uses file zero. Follow its first FilePos to the group
  // item containing the RWSD descriptors and the paired RWAR sample bank.
  const file = at(ref(info + 24, info), 0, info)
  const pos = at(ref(file + 20, info), 0, info)
  const group = at(ref(info + 32, info), u32(pos), info)
  const item = at(ref(group + 32, info), u32(pos + 4), info)
  check(u32(item) === 0)
  const wsd = u32(group + 16) + u32(item + 4)
  const war = u32(group + 24) + u32(item + 12)
  tag(wsd, 'RWSD')
  tag(war, 'RWAR')
  check(u32(wsd + 4) === 0xfeff0103 && u32(war + 4) === 0xfeff0100)
  const entries = wsd + u32(wsd + 16) + 8
  const waves = war + u32(war + 16) + 8
  const data = war + u32(war + 24)
  tag(entries - 8, 'DATA')
  tag(waves - 8, 'TABL')
  tag(data, 'DATA')

  const effects = {}
  for (const [key, id, label, index, length] of buttons) {
    const sound = at(sounds, id, info)
    check(u32(sound) < u32(strings) && u32(sound + 4) === 0 && b[sound + 22] === 3)
    tag(symbols + u32(strings + 4 + 4 * u32(sound)), label + '\0')
    const number = u32(ref(sound + 24, info))
    check(number === id)
    const entry = at(entries, number, entries)
    const settings = ref(entry, entries)
    const notes = ref(entry + 16, entries)
    check(u32(notes) === 1)
    const note = at(notes, 0, entries)
    check(u32(note) === index && index < u32(waves))
    const row = waves + 4 + 12 * index
    const wav = ref(row, data)
    tag(wav, 'RWAV')
    check(u32(wav + 4) === 0xfeff0102 && u32(wav + 8) === u32(row + 8))
    const wave = wav + u32(wav + 16) + 8
    tag(wave - 8, 'INFO')
    check(u32(wave) === 0x02000100 && b[wave + 6] === 0) // mono ADPCM, no loop
    const channel = wave + u32(wave + u32(wave + 16))
    const params = wave + u32(channel + 4)
    const start = wave + u32(wave + 20) + 8 + u32(channel)
    tag(start - 8, 'DATA')
    const end = u32(wave + 12) // inclusive DSP nibble address
    const count = (end >>> 4) * 14 + (end & 15) - 1
    check(count === length && start + Math.ceil(count / 14) * 8 <= wav + u32(wav + 8))
    // WsdPlayer applies 1.5× pitch to the cursor. Bake it into the effective
    // sample rate so the caller can play all three sounds at playbackRate 1.
    const pitch = view.getFloat32(settings) * view.getFloat32(note + 16)
    const rate = view.getUint16(wave + 4) * pitch
    const volume = b[sound + 20] / 127 * (b[note + 13] / 127)
    check(rate >= 16000 && rate <= 48000 && count <= rate * 1.5 && volume > 0 && volume <= 1)
    effects[key] = { rate, samples: decode(view, start, params, count, volume) }
  }
  return effects
}
