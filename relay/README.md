# Browser guests

Choose **Create room**, wait for the public connection check, and use **Copy invite link**. Send the complete link privately, including the text after the hash. Friends open it in a browser and choose **Join game**. Press **J** or **2** to join at the character selector. Use **W/S** to browse and **J** to choose. Click **Random Party** or press **R** at selection to join and draw an entire party, or to reroll your current party. The host starts with **Enter**. Keep the host tab and server running.

A room lasts for one host connection. Reloading the host or restarting the player creates a new invitation. A link gives anyone who has it access to a guest controller and the game video. Up to three guests can join. The room has no camera, microphone, or audio stream.

## Connections

The local Node server accepts the host browser on the loopback address only. Creating a room starts a separate temporary HTTP server on a random loopback port. Cloudflared publishes this guest page and its WebSocket route. The invite secret is a URL fragment that the browser supplies when joining over WSS. Only authenticated guests get game video or controls. The public server has no file browser or game data routes.

WebRTC carries video and controls when a direct connection works. When peers cannot connect directly, Cloudflare carries WebSocket video and controls. Network latency and bandwidth affect guest performance. AVC encoding targets 60 frames per second. The last-resort JPEG stream runs at a lower rate for browsers without compatible video codecs. No browser can turn repeated source frames into fresh game updates.

## Diagnostics

- If the guest page asks for the full link, check that the messaging app kept the fragment.
- If the temporary hostname no longer responds, create another room in the host browser and copy its new link.
- The guest status reads **Connected · Relay** while using the backup connection where screen width permits.

Run `node verify.cjs` for a public endpoint, signaling, controller, seat limit and frame routing check. This does not measure browser FPS.
