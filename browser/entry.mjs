import { $, loading, showError } from './interface.mjs'

if (location.hash && location.hash !== '#') {
  import('./guest.mjs').catch(error => showError(error.message))
} else {
  const file = $('file'), lobby = $('lobby')
  // A Windows/Linux or public host cannot opt a browser into local file
  // transport by adding a query to a link. Require the separate Mac launcher.
  const hd = location.protocol === 'http:' && location.hostname === '127.0.0.1' &&
    await fetch('/', { method: 'HEAD' }).then(r => r.headers.get('X-Rumble-Mac') === '1').catch(() => false)
  let started = false
  $('choose').textContent = 'Choose game file'
  $('choose').hidden = false
  $('note').replaceChildren('Use your US WiiWare .wad file.', document.createElement('br'), 'It stays on this device.')
  const classic = new URL(location.href).searchParams.get('mode') === 'classic'
  if (classic) {
    lobby.querySelector('h2').textContent = 'Original game'
    $('note').textContent = 'US WiiWare .wad · Single player · Temporary session'
  }
  if (hd) {
    $('choose').textContent = 'Choose game file for HD'
    $('note').replaceChildren('The local Mac helper runs your US WiiWare .wad.',
      document.createElement('br'), 'Your game stays on this Mac.')
  }
  async function openFile(input) {
    if (!input || started) return
    if (input.size !== 27330304) {
      $('error').textContent = 'Choose the US release of Pokémon Rumble for WiiWare.'
      file.value = ''
      return
    }
    started = true
    loading('Checking game…', 5)
    try {
      const { start } = await import('./player.js')
      await start(input, classic, hd)
    } catch (e) { showError(e.message) }
  }
  $('choose').onclick = () => file.click()
  file.onchange = () => openFile(file.files[0])
  window.addEventListener('dragover', event => {
    event.preventDefault()
    if (!started) lobby.classList.add('drop')
  })
  window.addEventListener('dragleave', () => lobby.classList.remove('drop'))
  window.addEventListener('drop', event => {
    event.preventDefault()
    lobby.classList.remove('drop')
    openFile(event.dataTransfer.files[0])
  })
}
