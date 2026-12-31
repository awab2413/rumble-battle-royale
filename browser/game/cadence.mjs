// Prefer a full-speed simulation. When a machine cannot draw every frame,
// use Rumble's own path for two or three updates and a draw. The VI and pad
// still tick between updates. Do not treat a load or a pause as game slowdown.
const manual = new Map([['auto', 0], ['full', 0], ['half', 2], ['third', 5]])
export class Cadence {
  constructor(setPeriod, { native = false } = {}) {
    this.setPeriod = setPeriod
    this.native = native
    this.mode = 'auto'
    this.scene = ''
    this.period = 0
    this.catchingUp = false
    this.good = this.slow = 0
    this.retry = 8
    this.retryHalf = 5
    this.settle = true
  }

  setMode(mode) {
    if (!manual.has(mode)) return
    this.mode = mode
    this.retry = 8
    this.retryHalf = 5
    this.apply(this.scene ? manual.get(mode) : 0)
  }

  setScene(name, rivals = 0) {
    if (name === this.scene) return
    const entering = this.mode === 'auto' && !this.native && name === 'arena'
    const constrained = this.period === 2
    this.scene = name
    this.retry = this.native ? 3 : 8
    this.retryHalf = this.native ? 4 : rivals ? 12 : 5
    // A selector that already dropped to 30 won't sustain 60 in the ring.
    // Carry that measurement across the fade, especially in Survival.
    if (entering && (constrained || rivals)) return this.apply(constrained && rivals ? 5 : 2)
    this.apply(name ? manual.get(this.mode) : 0)
  }

  apply(period) {
    this.good = this.slow = 0
    this.settle = true
    if (period === this.period && !this.catchingUp) return
    this.catchingUp = false
    this.setPeriod(period)
    this.period = period
  }

  // The Mac can measure how many retraces it owes before each update.
  // Pair updates only while recovering from a hitch. Resume full drawing
  // within half a frame, without changing the sustained load policy below.
  recover(lateFrames) {
    if (!this.native || this.mode !== 'auto' || this.scene !== 'arena' || this.period) return
    const catchUp = lateFrames > (this.catchingUp ? .5 : 2.5)
    if (catchUp === this.catchingUp) return
    this.catchingUp = catchUp
    this.setPeriod(catchUp ? 2 : 0)
  }

  record(speed, updates) {
    if (this.mode !== 'auto' || !this.scene || updates < 1 || speed < 1) return
    if (this.settle) { this.settle = false; return }
    if (!this.period) {
      this.slow = speed < 95 && updates < 57 ? this.slow + 1 : 0
      // Newly visible effects can stall one or two samples on a Mac
      // which otherwise has enough headroom for every frame. Back off
      // sooner if the simulation is falling substantially behind.
      const severe = speed < 83 && updates < 50
      const limit = (this.native ? 3 : 2) - Number(severe)
      if (this.slow >= limit) this.apply(2)
    } else {
      // A large field can still run slowly at 30 draws per second. Wait
      // for sustained slowdown so a new effect compiling doesn't cause a
      // switch. Recover in steps to avoid a jump from 20 straight to 60.
      if (this.period === 2 && this.scene === 'arena') {
        this.slow = speed < 90 && updates < 54 ? this.slow + 1 : 0
        if (this.slow >= 2) return this.apply(5)
      }
      this.good = speed >= 98 && updates >= 58 ? this.good + 1 : 0
      if (this.period === 5) {
        // Don't keep probing 30 during a crowded opening. Repeated probes
        // can cost several seconds of game speed each time.
        if (this.good >= this.retryHalf) {
          this.retryHalf = Math.min(40, this.retryHalf * 2)
          this.apply(2)
        }
      } else if (this.good >= this.retry) {
        this.retry = this.native ? Math.min(6, this.retry * 2) : this.retry * 2
        this.apply(0)
      }
    }
  }
}
