// An occasional cold start stalls before Dolphin publishes its first frame.
// Drop only a silent startup. Even one reply (including a refusal from a
// busy host) ends the retry window and releases our copy of the game.
export function startLocalGame(connect, file, { receive, fail, retrying }) {
  function attempt(again) {
    let socket, timer
    const stop = reason => {
      clearTimeout(timer)
      if (socket) socket.onopen = socket.onclose = socket.onerror = socket.onmessage = null
      file = null
      fail(reason)
    }
    try { socket = connect() } catch { return stop('Could not connect to the local Mac game.') }
    socket.binaryType = 'arraybuffer'
    socket.onerror = () => stop('Could not connect to the local Mac game.')
    socket.onclose = () => stop('The Mac session ended. Open Play Rumble.command again.')
    socket.onmessage = event => {
      clearTimeout(timer)
      file = null
      socket.onmessage = receive
      receive(event)
    }
    socket.onopen = () => {
      socket.onopen = null
      socket.send(file)
      timer = setTimeout(() => {
        socket.onmessage = socket.onerror = socket.onclose = null
        if (again) {
          retrying()
          // Give the host a moment to remove its temporary Wii directory
          // after the old socket closes. It allows just one session.
          socket.onclose = () => setTimeout(() => attempt(false), 1000)
        }
        socket.close()
        if (!again) stop('The Mac game did not start. Reopen Play Rumble.command and try again.')
      }, 15000)
    }
  }
  attempt(true)
}
