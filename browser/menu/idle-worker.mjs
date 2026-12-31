import { idlePortrait } from '../catalog/portraits.mjs'

// Sample one native CHR0 cycle at the toy's playback rate. Hand back a
// strip of square frames so the host can animate a full party with blits.
self.onmessage = ({ data: { icon, model } }) => {
  const size = 176
  const duration = model.motion.frames / (0.06 * model.motion.rate)
  const count = Math.min(36, Math.ceil(duration / 50))
  const stride = size * size * 4
  const pixels = new Uint8ClampedArray(stride * count)
  let span
  for (let i = 0; i < count; i++) {
    const pose = idlePortrait(model, size, duration * i / count)
    span = pose.span
    pixels.set(pose.pixels, stride * i)
  }
  self.postMessage({ icon, duration, count, span, width: size, height: size * count, pixels }, [pixels.buffer])
}
