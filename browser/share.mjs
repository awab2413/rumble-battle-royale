// A local room can offer a private HTML file by itself. The guest page is
// exposed on a temporary URL only if its host explicitly selects Make Link.
// Keep the room fragment in this tab, separate from the tunnel control token.
export function guestLink({ fetch, onLost, interval = 30000 }) {
  let current, releasing
  const validToken = token => typeof token === 'string' && /^[a-f0-9]{32}$/.test(token)
  async function request(action, token = 'request') {
    const res = await fetch('/rooms/v1/share/' + action, {
      method: 'POST', headers: { 'X-Rumble-Share': token },
      keepalive: action === 'stop', cache: 'no-store', redirect: 'error',
      mode: 'same-origin', credentials: 'omit', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(action === 'start' ? 45000 : 8000),
    })
    if (!res.ok) throw Object.assign(Error('The guest link is unavailable.'), { status: res.status })
    if (action === 'token' || action === 'start') return res.json()
  }
  function release(token) {
    if (validToken(token)) return request('stop', token).catch(() => {})
  }
  function close() {
    const session = current
    current = null
    if (!session) return
    clearTimeout(session.timer)
    clearTimeout(session.expiry)
    // A new room can be opened immediately after this one. Finish releasing
    // even a pending claim before asking the launcher for its next token.
    if (session.token) releasing = release(session.token)
    else if (session.claim) releasing = session.claim.then(({ token }) => release(token)).catch(() => {})
  }
  function lost(session) {
    if (current !== session) return
    close()
    onLost?.()
  }
  function schedule(session) {
    clearTimeout(session.expiry)
    session.expiry = setTimeout(lost, session.leaseMs, session)
    session.timer = setTimeout(renew, session.interval, session)
  }
  async function renew(session) {
    if (current !== session) return
    try {
      await request('renew', session.token)
      if (current === session) schedule(session)
    } catch (error) {
      if (current !== session) return
      if (error.status >= 400 && error.status < 500) return lost(session)
      // A transient failure can recover, but it never extends the last lease.
      session.timer = setTimeout(renew, Math.min(5000, session.interval), session)
    }
  }
  async function create(roomURL) {
    const fragment = new URL(roomURL).hash
    if (!/^#room=[a-f0-9]{32}&key=[a-f0-9]{32}&transport=peer$/.test(fragment)) {
      throw Error('Create an online room first.')
    }
    if (current) throw Error('A guest link is already active.')
    const session = current = {}
    try {
      if (releasing) await releasing
      if (session !== current) return
      session.claim = request('token')
      const { token } = await session.claim
      if (session !== current) return
      if (!validToken(token)) throw Error('No link token.')
      session.token = token
      const { origin, leaseMs = 120000 } = await request('start', token)
      if (session !== current) return
      if (typeof origin !== 'string' || !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$/.test(origin) ||
          !Number.isSafeInteger(leaseMs) || leaseMs < 4 || leaseMs > 2147483647) throw Error('Unexpected guest page.')
      session.leaseMs = leaseMs
      session.interval = Math.min(interval, Math.floor(leaseMs / 4))
      schedule(session)
      return origin + '/' + fragment
    } catch (error) {
      if (current !== session) return
      close()
      throw error
    }
  }
  return { create, close }
}
