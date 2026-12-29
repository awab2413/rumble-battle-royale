#!/bin/zsh
set -eu
export PATH="/opt/homebrew/bin:$PATH"
folder="${0:A:h}"
[[ -d "$folder/.player/modes" ]] || folder="$HOME/Games/Rumble Battle Royale"
if [[ ! -x "$folder/.player/modes/accelerator/client" ]]; then
 print 'Run setup.py first. See README.md for the required Dolphin files.'
 exit 1
fi
cd "$folder/.player/modes"
url=http://127.0.0.1:4324/
rumble_is_ready() {
 /usr/bin/curl -fsSI --max-time 2 "$url" 2>/dev/null | /usr/bin/grep -iq '^X-Rumble-Player: local-hd'
}
if ! rumble_is_ready; then
 node accelerated.cjs >server-modes.log 2>&1 &
 server=$!
 trap 'kill "$server" 2>/dev/null || true' EXIT
 for n in {1..60}; do
  rumble_is_ready && break
  sleep 0.15
 done
 rumble_is_ready || { cat server-modes.log; exit 1; }
fi
/usr/bin/open -a "Google Chrome" "$url"
if [[ -n "${server:-}" ]]; then
 print 'Leave this window open while playing. Close it when finished.'
 wait "$server"
fi
