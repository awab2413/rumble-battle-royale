// Optional single-player host transport. This is never mounted on a public
// room server and cannot read a user-supplied path or an existing save.
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocketServer, WebSocket } from 'ws'
import { rumbleWad } from '../bootstrap/us1.mjs'

const size = 27330304
const modes = new Set(['teams', 'quick', 'classic'])

export function acceleratedHost() {
  const sessions = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: size })
  const jobs = new Set()
  let busy = false
  async function session(ws, mode) {
    const send = body => {
      if (ws.readyState !== WebSocket.OPEN) return
      ws.send(Buffer.isBuffer(body) ? body : JSON.stringify(body))
    }
    const fail = message => {
      send({ type: 'rumble', error: message })
      ws.close()
    }
    ws.on('error', () => ws.terminate())
    if (busy) return fail('A game is already running on this Mac. Use the original Chrome tab.')
    busy = true
    let child, dir, started = false
    const timer = setTimeout(() => ws.close(), 12000)
    const done = new Promise(resolve => ws.once('close', () => {
      clearTimeout(timer)
      if (child && child.exitCode == null && !child.signalCode) {
        child.once('close', resolve)
        child.kill()
      } else resolve()
    }))
    async function launch(wad) {
      if (wad.length !== size || createHash('sha256').update(wad).digest('hex') !== rumbleWad) {
        return fail('Choose your original US v1 WiiWare WAD.')
      }
      dir = await mkdtemp(join(tmpdir(), 'rumble-hd-'))
      const home = join(dir, 'home')
      await Promise.all(['home', 'save', 'system/dolphin-emu/Sys/Wii'].map(name =>
        mkdir(join(dir, name), { recursive: true, mode: 0o700 })))
      await writeFile(join(dir, 'game.wad'), wad, { flag: 'wx', mode: 0o600 })
      if (ws.readyState !== WebSocket.OPEN) return
      child = fork(new URL('../mac/engine.mjs', import.meta.url), [mode], {
        cwd: dir, env: { HOME: home, TMPDIR: dir, PATH: '/usr/bin:/bin' },
        serialization: 'advanced', execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      })
      // Libretro also logs optional firmware and cheat-file notices on this
      // no-save boot. Keep private filenames out of browser and server logs.
      child.stderr.resume()
      child.on('message', send)
      child.on('error', () => fail('Could not start the Mac game process.'))
      child.once('close', () => {
        if (ws.readyState === WebSocket.OPEN) fail('The Mac game process stopped. Reopen Play Rumble.command.')
      })
    }
    let launchJob
    ws.on('message', (data, binary) => {
      if (!started && binary) {
        started = true
        clearTimeout(timer)
        launchJob = launch(data).catch(() => fail('Could not open the temporary Mac game session.'))
        return
      }
      if (binary || !child?.connected || data.length > 16384) return ws.close(1008)
      try {
        const message = JSON.parse(data)
        if (!['rumble-pad', 'rumble-control', 'audio'].includes(message?.type)) return ws.close(1008)
        child.send(message)
      } catch { ws.close(1008) }
    })
    try {
      await done
      await launchJob
    } finally {
      try {
        if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 })
      } finally { busy = false }
    }
  }

  return {
    accept(req, socket, head, host) {
      const mode = req.url.slice('/local-game/'.length)
      if (req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== host ||
          req.headers.origin !== 'http://' + host || !modes.has(mode)) return socket.destroy()
      sessions.handleUpgrade(req, socket, head, ws => {
        const job = session(ws, mode).catch(() => ws.terminate())
        jobs.add(job)
        job.finally(() => jobs.delete(job))
      })
    },
    async close() {
      for (const ws of sessions.clients) ws.terminate()
      sessions.close()
      await Promise.allSettled(jobs)
    },
  }
}
