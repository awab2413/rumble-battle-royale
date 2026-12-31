// Local HD host worker. Guests use the same WebRTC client as the Wasm game.
import {
  AUDIO_PCM_HEADER, AUDIO_PCM_STATE_MUTED, AUDIO_PCM_STATE_RUNNING,
  audioPcmAvailableFrames, openAudioPcmRing, requestAudioPcmEpoch, writeAudioPcm,
} from './src/audio-pcm-ring.js'
import { startLocalGame } from './game/hd-boot.mjs'

const views = { Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, Float32Array, Int16Array }
const codec = { codec: 'avc1.64002a', optimizeForLatency: true }
let ws, decoder, ring, muted = true, failed = false
let rendered = 0, last = 0, frame = 0

function fail(message) {
  if (failed) return
  failed = true
  ws?.close()
  if (decoder && decoder.state !== 'closed') decoder.close()
  postMessage({ type: 'rumble', error: message })
}

function playSamples(data) {
  if (!ring || muted) return
  const pcm = new Int16Array(data, 2)
  const h = ring.header
  if (Atomics.load(h, AUDIO_PCM_HEADER.EPOCH) !== Atomics.load(h, AUDIO_PCM_HEADER.EPOCH_ACK)) return
  // Four retraces of headroom at 48 kHz. Bound the delay after catch-up
  // so new hits stay close to their sound even on a busy Mac.
  if (audioPcmAvailableFrames(h) < 5200) writeAudioPcm(ring, pcm, pcm.length / 2)
  if (audioPcmAvailableFrames(h) >= 3200) Atomics.store(h, AUDIO_PCM_HEADER.STATE, AUDIO_PCM_STATE_RUNNING)
}

function readMenu(data) {
  const size = new DataView(data).getUint32(4, true)
  const source = new TextDecoder().decode(new Uint8Array(data, 8, size))
  const base = 8 + size + (-size & 7)
  const resources = JSON.parse(source, (_, value) => {
    if (!Object.hasOwn(views, value?.viewType)) return value
    return new views[value.viewType](data, base + value.start, value.length)
  })
  postMessage(resources, [data])
}

function receive({ data }) {
  if (failed) return
  if (typeof data === 'string') {
    const message = JSON.parse(data)
    // Restoring the selector stops the game clock. Drain any queued
    // battle sounds and wait for the new match to fill the ring again.
    if (message.progress === 'return' && ring && !muted) requestAudioPcmEpoch(ring)
    if (message.speed !== undefined) {
      const now = performance.now()
      if (last) message.fps = Math.round(1000 * rendered / (now - last))
      last = now
      rendered = 0
    }
    postMessage(message)
    return
  }
  const kind = new Uint8Array(data)[0]
  if (kind === 4) return readMenu(data)
  if (kind === 3) return playSamples(data)
  if (kind !== 1 && kind !== 2) return fail('Invalid local picture.')
  decoder.decode(new EncodedVideoChunk({
    type: kind === 1 ? 'key' : 'delta', timestamp: Math.round(frame++ * 1001000 / 60),
    data: new Uint8Array(data, 1),
  }))
}

async function start({ canvas, file, mode }) {
  if (location.hostname !== '127.0.0.1' || location.protocol !== 'http:') {
    throw Error('Use Play Rumble.command on this Mac.')
  }
  if (!self.VideoDecoder || !(await VideoDecoder.isConfigSupported(codec)).supported) {
    throw Error('Turn on graphics acceleration in desktop Chrome and reopen the game.')
  }
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })
  decoder = new VideoDecoder({
    output(picture) {
      try {
        ctx.drawImage(picture, 0, 0, canvas.width, canvas.height)
        rendered++
      } finally { picture.close() }
    },
    error: () => fail('Chrome could not display the Mac video. Check hardware acceleration.'),
  })
  decoder.configure(codec)
  const url = 'ws://' + location.host + '/local-game/' + mode
  startLocalGame(() => {
    ws = new WebSocket(url)
    return ws
  }, file, {
    receive, fail,
    retrying: () => postMessage({ type: 'rumble', progress: 'retry' }),
  })
}

self.onmessage = ({ data }) => {
  if (data.type === 'start') return start(data).catch(error => fail(error.message))
  if (data.type === 'worklet') {
    ring = data.sab && openAudioPcmRing(data.sab)
    return
  }
  if (data.type === 'audio') {
    muted = data.muted
    if (ring) requestAudioPcmEpoch(ring, muted ? AUDIO_PCM_STATE_MUTED : undefined)
  }
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data))
}
