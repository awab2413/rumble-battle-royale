# Browser rooms

One host runs the game and owns P1. Up to three guests can build their teams on separate menus and then share the game view. The host renders every view and sends video and optional audio over WebRTC. The game files and save stay on the host's device. The network client has no file picker, camera capture, or microphone capture.

## Local testing

Use Node 20+, npm and Python 3.9+. From the repository root, install the locked packages before running the [browser build](../README.md).

```sh
npm ci --prefix browser/net
python3 browser/serve.py --build-only
node browser/net/server.mjs --port 5187
```

Open [the room server](http://127.0.0.1:5187/) on this device. It serves browser runtime files under `.player/browser/` and signaling at `/rooms/v1`. A loopback invite works only on the same device. For a friend elsewhere, use one of the options below. Never put private files in the staging folder.

## Connecting from different networks

**Create link from a local game.** Start the local Node server and choose **Play online**. You can save the private HTML invite. If the launcher finds `cloudflared`, it also offers **Create link**. Only that separate action starts a temporary Cloudflare Quick Tunnel. Share the whole link privately, including the part after `#`. Keep the host tab and server open.

The launcher checks an explicit absolute `CLOUDFLARED_PATH` first. If unset, it checks absolute directories on `PATH`, Homebrew and `.player/tools/cloudflared` (`cloudflared.exe` on Windows). Restart the launcher after installing a trusted copy. Discovery only checks local files. A server configured with `PUBLIC_ORIGIN` has this feature disabled.

The temporary public site serves one generic guest document at its root. The room fragment is added in the host browser. The tunnel uses its own loopback listener and cannot serve the launcher, game files, local controls or WebSockets. Cloudflare receives requests for that guest page. PeerJS handles signaling and WebRTC carries gameplay, as in the standalone file option. Closing the room stops the tunnel. If the host disappears, the link expires within two minutes of the last renewal. An expired link prevents new page loads. Players already connected can continue until the room ends.

**Hosted room.** Run the Node server on loopback on a machine behind your HTTPS reverse proxy. Set `PUBLIC_ORIGIN` to the site's exact HTTPS origin, without a path or trailing slash. Both players open that same website. Host and guests need only a browser. The website operator runs Node.

```sh
PUBLIC_ORIGIN=https://play.example.org node browser/net/server.mjs --port 5187
```

Protect the site with access control at the proxy, including WebSocket upgrades. Anyone who can reach the site can create a room. Keep port 5187 private. Forward the original Host and Origin, use one Node instance for the room's lifetime, and preserve the isolation headers. The site must serve the app at its origin root. A [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) inside a private site's configuration can use `reverse_proxy 127.0.0.1:5187`. The application keeps no room log. Keep request bodies, invite fragments, WebSocket frames, and TURN credentials out of proxy and analytics logs too.

The server signals WebRTC and forwards game status. A guest requests fallback if direct video fails or takes more than three seconds to start or resume. Only then does the host send silent JPEGs through the room server, at up to 12.5 fps. The server sends frames only to guests that requested them. The host encodes the shared game once per frame. Each personal menu uses a separate JPEG addressed to the current guest connection. A reconnect gets a new address. Slow clients skip frames. If direct video starts later, that guest stops receiving JPEGs.

For difficult networks, optionally configure a [coturn server with TURN REST authentication](https://github.com/coturn/coturn/blob/master/README.turnserver). Use `--use-auth-secret` on coturn. Inject its shared secret into the Node service as `TURN_SECRET` from your secret manager. Set `TURN_URLS` to comma-separated TURN URLs, for example `turn:turn.example.org:3478,turns:turn.example.org:5349?transport=tcp`. The browser receives temporary one-hour credentials. Do not include the shared secret in JavaScript or an invite.

**Static guest page.** A static HTTPS site can serve the prepared room client and compatible guest UI. The host can open its own local browser build and supply that guest page as `baseURL`. Peer mode loads the pinned local [PeerJS](https://peerjs.com/docs/) client on demand, uses PeerJS cloud signaling and a public STUN server by default, and sends media, status, and inputs via WebRTC. If the media connection fails but the PeerJS data connection stays open, the guest can keep playing with silent JPEG video. The host allows one picture in flight per guest and waits for its receipt before sending another. A peer's private menu always travels on their own connection. Networks that block peer connections may need TURN or a hosted room. Use `peerOptions` and `iceServers` on both ends to configure your own signaling and ICE providers. Supply short-lived credentials where needed.

**Standalone guest file.** A host can also give a friend a private HTML invitation for peer mode. The guest opens the file in a browser. It embeds the guest controls and PeerJS, with the upstream license. The guest file still needs network access to reach signaling and the host. Keep it private just like a full invite link. Only open files from trusted hosts.

For either mode, share the full invite privately. The room identifier and key are in the fragment. The full link grants a free seat and access to the shared game picture and status. Browser peers may learn each other's IP addresses. PeerJS receives the peer identifiers. The same-origin room server receives the room key over its socket. Closing or reloading the host ends the room.

## UI integration

Import `createRoom`, `readInvite`, and `joinRoom` from `./net/rooms.js`. Room creation and joining are explicit user actions.

- `await createRoom({canvas, audioTrack, blockedMask, sourceForSeat, preferH264, onMenu, onPad, onSeats, onClose})` returns `{url, transport, broadcast, setBlocked, refreshSources, close}`. Use a composited game canvas. An optional caller-owned `stream` overrides canvas capture for WebRTC. Caller-owned tracks stay live on close.
- The Mac host sets `preferH264` to offer H.264 first for guest video. Other codecs stay available. If the browser cannot set codec preferences, it uses its usual order.
- `transport: "auto"` chooses the same-origin socket server when its capability header is present. A different-origin `baseURL` or a static site selects `"peer"`. Explicit values are `"peer"` and `"socket"`.
- `onPad(seat, mask)` receives a held bitmask from 0 through 8191. Guest seats 1, 2, 3 map to P2, P3, P4. `onSeats(mask, players)` reports occupied bits 2, 4, 8 and an array of `{seat,route}`. `setBlocked(mask)` reserves seats for new arrivals. It leaves present players connected.
- `broadcast(state)` accepts up to 64 KiB of UTF-8 JSON. Send a small public HUD snapshot on changes. The latest snapshot is sent to late joiners. Keep personal menu state out of this broadcast.
- `readInvite()` returns a parsed invitation or null. `await joinRoom({video,canvas,onSeat,onState,onRoute,onLatency,onClose})` reads the current invite and returns `{seat,send,menu,close}`. The guest video and fallback canvas must both be present. The client toggles their `hidden` attributes. `"direct"` means WebRTC, including TURN if configured, and `"relay"` means silent JPEG fallback over the current room connection (WebSocket or peer data channel). Latency is round-trip milliseconds.
- Guests start muted for autoplay. In a [sound button click handler](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/play), set `video.muted = false` and call `await video.play()`. Handle playback rejection. Call `send(mask)` for each controller change and `close()` when leaving. Reopen the same invite in the same tab to request your previous seat.

### Personal menus

The optional host callback `sourceForSeat(seat)` runs after the guest's first `onSeats` notification. Return `{canvas, audioTrack}` for a personal view or `null` for the game. Keep each private canvas separate from the shared one. Personal captures target 30 fps and are silent if the audio track is omitted. Shared capture targets 60 fps. Changing what is drawn on an existing canvas needs no network calls.

Call `await room.refreshSources()` when guests change views or audio tracks. The room checks each seat, reuses unchanged captures and switches WebRTC tracks on the existing connection. It stops its own obsolete video captures and leaves supplied audio tracks running. Closing the room releases the remaining captures.

Call `guest.menu(event)` for a pointer or search command. Send `{kind, x, y}` with `kind` set to `"tap"`, `"hover"` or `"page"`, integer logical coordinates from 0 to 639 and 0 to 479, and optional `dir` of -1 or 1. Search accepts `{kind: "search", value}` with a string up to 24 characters. While searching, send `{kind: "searchKey", key}` for Enter, ArrowUp or ArrowDown so the host receives the final edit before acting on it. Invalid events and calls after close return false. Commands use the ordered signaling link. The host validates the fields again and calls `onMenu(seat, event)` with the seat assigned to that connection. Check the current game phase before accepting edits.

### Local link controls

Offer link creation only when `HEAD /` returns `X-Rumble-Share: 1` and a PeerJS room is open. Send empty same-origin POSTs to the loopback launcher. Never send the room ID or key to these endpoints.

| Path | X-Rumble-Share header | Success |
| --- | --- | --- |
| `/rooms/v1/share/token` | `request` | JSON `{token}` valid for 30 seconds before startup |
| `/rooms/v1/share/start` | The token | JSON `{origin, leaseMs}` after a guest-page readiness check |
| `/rooms/v1/share/renew` | The token | HTTP 204, renews the two-minute lease |
| `/rooms/v1/share/stop` | The token | HTTP 204, cancels a pending or active link |

Allow up to 35 seconds for startup. Append `/` and the private peer fragment in the browser. Renew every 30 seconds while the room is open. Stop on close or page exit with `keepalive: true`. The launcher permits one pending or active link at a time. A conflict returns HTTP 409. Keep the invite file available if startup fails.

### Disconnects and controls

Button changes use reliable ordered delivery. When a connection switches paths, the guest resends recent changes with their original sequence numbers so an early release cannot erase a quick tap. The host ignores repeats. The guest also refreshes its held buttons every 120 ms.

After 700 ms without fresh input, the host releases held buttons. An explicit leave frees the seat immediately. For a dropped connection the game requests automatic recovery (`reconnect: true`). The host discards the lost connection, clears movement and holds the seat and draft for 15 seconds. Only the returning tab's ticket can reclaim the seat during that interval. P1 sees “Rejoining” while it is held. If a connection stalls without closing, 15 seconds without controller, menu or ping traffic frees the seat.

The same tab can reclaim its seat with a single-use token kept in session storage. The token stays out of the invite. On a quick reload the host waits up to two seconds from the old connection's last activity. The returning guest takes only the original seat. If the old connection is active, someone else has taken the seat, or the host has closed it for the round, the guest sees a message explaining when to retry. Another tab or a browser that blocks storage may need to wait for a seat to become free.

### Building the standalone guest template

Use `await buildGuest({entry, html, css, outFile})` from `bundle.mjs` during the browser build. Pass the guest-only module and template paths, an ordered array of stylesheet paths and an absolute output path. The HTML needs one `<!--GUEST_CSS-->` marker, one `<!--GUEST_JS-->` marker and one literal `__ROOM_FRAGMENT__` in a quoted script string. The builder uses [esbuild's inline script and style escaping](https://esbuild.github.io/api/#supported) and checks the emitted code before insertion. It strips the upstream test TURN account from the generated client.

The template contains no invite. In the host browser, validate the complete fragment against `/^#room=[0-9a-f]{32}&key=[0-9a-f]{32}&transport=peer$/` before inserting it into that placeholder. Never store personalized HTML in the build directory. A socket invitation requires the hosted origin.

## Verification

```sh
npm test --prefix browser/net
```

For the input and reconnection checks alone, run `node --test browser/net/tests/reliability.test.mjs`. These tests use an in-memory clock and simulated transport endpoints.

Run `node --test browser/net/tests/share.test.mjs` for the local link controls. These tests simulate the tunnel process and check a real second loopback listener without contacting Cloudflare. For a private full-game test, set `RUMBLE_WAD` and `CHROME_PATH`, then run `npm --prefix browser/net run test:live` against a prepared browser build. It exercises the downloaded invitation with local PeerJS signaling, a private draft reconnect, and a second reconnect during Co-op Survival. It skips when either variable is missing.

Tests use temporary synthetic frames, silent audio tracks, and loopback-only signaling. Use Playwright Chromium, installed Google Chrome, or set `CHROME_PATH` to a browser executable. The suite checks direct and JPEG routes, personal menu isolation, view and audio switching, menu validation, four browser sessions, keyboard, simulated gamepad and touch controls, stale input release, room capacity, disconnect, rejoin, HUD delivery, isolation headers, credential provisioning and a standalone file guest. It does not exercise PeerJS cloud, real TURN allocation, or separate internet connections.
