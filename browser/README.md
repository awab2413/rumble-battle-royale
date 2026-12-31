# Rumble in the browser

One player opens their US WiiWare game in Chrome. Up to three friends can join from separate browsers. The host runs the original game, global battle rules and CPU players. Every guest gets a separate team menu and then sees the same fight.

## Play

1. On Mac open **[Play Rumble.command](../Play%20Rumble.command)**. From a terminal run `python3 browser/serve.py --auto`. The launcher reuses a running game. On Apple silicon it prefers the local Mac helper for 1080p play and otherwise runs the same game inside Chrome. The first build needs Git, Python 3.9+, Node.js 20+, npm and internet access. Mac acceleration also needs Apple Command Line Tools and a Node installation with headers.
2. Leave the Terminal window open. In desktop Chrome with hardware acceleration enabled, choose or drop the original US v1 WiiWare WAD onto the page. The host checks the file and executable before patching a temporary session. You don't need Dolphin.app or a save.
3. Choose **Battle Royale** for player and CPU teams, **Co-op Survival** to fight together, or **Survival Battle** to face each other and 8, 12 or 19 CPU rivals. Choose one to three lives under **Team Size**, select an arena and pick **Choose Pokémon**.
4. Choose a toy or one of its two moves to edit it. **Default Moves** restores the suggested pair. Select a teammate again to swap places. Search by name or three-digit number. Use the type arrows to narrow the list. Gold stars indicate a move matching one of the toy's own types. The move panel shows the attack's base power and relative speed. **Random Team** fills only your own team.
5. Each friend presses **Ready!**. P1 chooses **Start Battle!** after the game has finished opening the ring. When a toy goes down the next one comes in with full HP. P1 chooses **Next Round** after the result. Everyone keeps their team and can change it before the rematch. **Battle setup** returns everyone to the team menu without scoring the round.

### Invite friends

Choose **Invite Friends** before starting the battle. Guests can build their teams while P1 changes the rules. Rule changes clear their ready state.

- **Play online → Create link → Copy link** opens a temporary Cloudflare guest page. This option appears with a working `cloudflared` executable, which you can install on a Mac with `brew install cloudflared`. Restart the launcher after installing it. Send the full link privately. The part after `#` is required.
- **Play online → Save invite file** makes a small private HTML invite. Send that one file to a friend. They save it and open it directly in Chrome. Preview panes often disable scripts. This option works without cloudflared.
- **On this device** makes a local invite for a second tab on the host computer. A loopback address only works on that computer.

Guests click **Join game** and receive a controller slot. They need no game, save or emulator. Keep the host tab open, visible and awake. **Close room** disconnects guests and stops an active link. Do not post a live link or invite file. Anyone who has it can use an available seat.

If a guest loses connection, keep their tab open. The game tries to rejoin the same seat automatically, and the host holds it for 15 seconds after a disconnect. A guest in the team menu should press **Ready!** again. If only the video connection fails, the same link can keep showing the fight at a lower frame rate without sound.

The online options contact PeerJS for signaling and use WebRTC for video, audio and controls. A direct peer may see the other peer's network address. Network restrictions can prevent a direct connection. The optional Cloudflare link serves the guest page only. It doesn't relay gameplay. See [browser rooms](net/README.md) for routing details, testing and separately hosted relay options.

### Controls

| Action | Keyboard | Standard gamepad |
| --- | --- | --- |
| Move or browse | WASD or arrows | Left stick or D-pad |
| Confirm or attack with move 2 | J, X or 2 | Bottom face button |
| Back or attack with move 1 | K, Z or 1 | Right face button |
| Next page or Protect | Space | Left face button or right shoulder |
| Previous page or sprint | Shift or C | Top face button or left shoulder |
| Random team or random highlight | R | Select |
| Ready or start | Enter | Start |
| Search in the collection | / | Use the on-screen search field |
| Fullscreen | F | Use the fullscreen button |

Mouse and touch work directly on the menus. Hold a guest phone upright for a larger team and move picker. Hold a Pokémon or move to preview it, swipe sideways to turn the page and tap to choose. Turn the phone sideways for a wider view of the same arena. The **?** menu toggles touch controls and lets the host change the frame rate. Sound starts muted on each device. Use the speaker icon for the game's own audio and menu effects. Nothing needs microphone or camera access.

### Co-op Survival

Pick a boss, then take on the arena solo or with up to three friends. Your attacks cannot damage teammates. Each player keeps their own reserves. A player who loses their last Pokémon can watch the others finish the run.

| Players | Wave 1 | Wave 2 | Wave 3 |
| --- | --- | --- | --- |
| 1 | 4 | 6 | 8 |
| 2 | 6 | 8 | 10 |
| 3 | 8 | 10 | 12 |
| 4 | 10 | 12 | 14 |

Beat each wave within 60 seconds. The clock refills between waves. Your HP and remaining lives carry over. The last fight is against **Mewtwo**, **Dialga**, **Palkia** or **Giratina**. The boss has more HP against larger groups. Water (C) and Sand (B) give the boss a solo entrance. Lava (A) adds two guards and Sky (S) adds three. Beat the boss and any guards to win together, even if only one teammate survives. If everyone runs out of lives or the timer expires, the whole team loses.

### Match rules

- Choose one toy per life in battle order. A species can appear only once on each team. Different players may choose the same species. The picker reads all 257 species and 14 extra forms in this release, including original model sizes and idle animations. Move choices come from the toy's own game data. The second move can be removed.
- Every player and CPU team toy has **700 Power at level 40**. The game still calculates attack, defense, HP, type interactions, speed and knockback. Narrowed base stats leave room for faster or tougher Pokémon. Hidden Power gets the same roll in every slot. Native Survival rivals use the same species adjustments and their own level, HP and AI rules.
- The custom matches reserve Protect for the shared guard button. Native Protect and Detect would grant an extra shield. The picker also omits six direct or linked KO moves, Explosion, Selfdestruct and four moves that need an ally. The remaining 363 moves are distributed across the species' own learnsets. Every toy needs at least one attack that can finish a fight by itself. See [move rules](battle/loadout.mjs).
- **Protect** lasts 24 game updates (0.4 seconds). You can walk with the shield up. A hit in its first 9 updates (0.15 seconds) flashes gold and cuts the recharge from three seconds to two. While the shield is still up, press a new attack or start a moving sprint to drop it and act immediately. A later hit flashes blue and leaves 4 updates of recovery after the shield drops. Miss completely and you are open for 12 updates (0.2 seconds). Recharge starts on activation. Holding Protect cannot trigger a second shield.
- Sprint is 1.7× walking speed for up to three seconds. The bar starts recharging after half a second. Empty it completely and you have to let it refill.
- In the two free-for-all modes, the last team standing wins. In Survival Battle, all native rivals also have to be defeated. The initial 60 seconds can extend once by 50 seconds. At the deadline, live native rivals prevent a player win. Otherwise remaining lives decide, followed by current HP as a fraction of maximum HP. A perfect tie gives no winner.
- These are starting balance settings. Attack range, type advantages and team composition still matter. For tuning, see [the arena](arena/README.md) and [roster calculations](bootstrap/roster.mjs).

### Performance and troubleshooting

Press **F** for fullscreen. On desktop, move the pointer to bring the toolbar back during play. Use **?** for the frame rate and touch controls. The widescreen picture preserves the Wii camera. Displays wider or taller than 16:9 keep the full frame, including the timer, radar and moves. The meters use the spare space below the arena when there is room. Touch screens reserve space for the controller.

- **Mac acceleration** (`python3 browser/serve.py --hd`, port 5188) runs the original Wii game on the Mac through a native libretro Dolphin core. It renders the geometry at 3× resolution and displays the widescreen picture at 1920 × 1080 in Chrome. The renderer filters angled surfaces, smooths toy outlines, lifts midtones and adds a slight glow around bright effects. Chrome handles the picture through WebCodecs, along with menus, controls, sound and invites.
- **Chrome only** (`python3 browser/serve.py`, port 5186) requires WebGPU and WebAssembly threads in Chrome. The renderer uses a 1280 × 960 buffer with the Wii widescreen aspect applied on display. Local browser storage can cache translations for future loads. This path can be slower in crowded matches.
- **Both** use a 1920 × 1080 menu canvas on the host. Keep the host tab visible during play. The title appears while the game prepares the native selector. If **Start Battle!** still says **Loading...**, wait on the team screen.

The toolbar reports game speed and picture rate separately. **100% speed** means the game clock advances in real time. The target is 59.94 updates per second. In Auto, HD can briefly process two updates per picture to recover from a hitch. Controls still run on both updates. A crowded arena, new effects, other heavy apps or several connected guests can still cause slowdown. Try a smaller field or the 30 fps setting. Refreshing closes the room and resets the team.

### Where the game runs

In WebAssembly mode the game file stays in Chrome. The HD launcher accepts the selected file only on a same-origin loopback socket on this Mac and verifies the US release again before writing a temporary copy. It allows one game session at a time. A child process runs with a private home directory and temporary Wii data. Closing that tab or quitting the launcher ends the session and removes the directory. A forced system shutdown or crash could leave temporary files behind. Neither launcher opens a desktop save. No game file or game directory is served to guests. An HD session cannot be started through a public room server, the guest page or a URL flag.

If the local game sends nothing for 15 seconds after you select the file, the HD tab closes that session and tries once more with the same file. Any response ends this retry window, including a notice that another HD tab is already playing.

The ordinary [single-player game](http://127.0.0.1:5186/?mode=classic) starts at the Wii Remote screen with a fresh temporary session. Press J through the opening. The [quick selector](http://127.0.0.1:5186/?mode=quick) uses 24 temporary toys and the original multiplayer list. These are separate options for comparison. The full custom team menu is at [the main address](http://127.0.0.1:5186/).

## Implementation

The WebAssembly host executes the WAD's original PowerPC executable in [wasm-dolphin at a907b37](https://github.com/dougchansan/wasm-dolphin/tree/a907b37f3b9d9d81df68fa676adf6dc95035a1e3). This is a browser port of the Wii runtime with a PowerPC-to-WebAssembly JIT and WebGPU renderer. The [matching decompilation](https://github.com/revvmp/pokemon-rumble-decomp/tree/cef1bf309a0260ee7cc03e735097499e779e6aca) targets a Wii executable. Its symbols and source identify the original session, script, actor, input and UI paths used here. This build does not recompile the decompiled game C++ into a browser target.

| Component | Responsibility |
| --- | --- |
| [Launcher](serve.py) and [runtime](runtime.py) | Install locked tools, verify the runtime against [the manifest](runtime.sha256), build the private site and serve it on loopback. |
| [Build](prepare.py) | Reuse the desktop controller and script edits. Adapt the pinned worker's disc-oriented loader to boot a verified WiiWare channel and disable remote game-cache seeding. |
| [Worker](controller.js) | Verify the US executable and original code ranges, install the controller, locate the matching script archive in Wii memory, and drive the battle rules from the game's own pad samples. |
| [Mac bridge](mac/core.cpp) and [renderer](mac/video.h) | Run the same WAD on an Apple silicon Mac. Send a hardware H.264 picture and stereo game sound to the local [host worker](mac-player.mjs). |
| [Session](game/session.mjs) | Use the original game pad samples and shared rule loop with either the browser worker or the [Mac adapter](mac/engine.mjs). |
| [Fresh profile](bootstrap/README.md) | Use native methods for the temporary slot. Keep a private selector checkpoint in the worker file system or local process memory. Restore it before each new draft. |
| [Catalog](catalog/README.md) and [menus](menu/view.mjs) | Decode the game's layout images, type colors, fonts, species, attacks, model meshes, animations and arena previews on the host. Preserve personal menus before switching to the arena stream. |
| [Battle](battle/README.md) and [arena](arena/README.md) | Commit the selected toys into unused native records, guide the selector with real controller inputs, apply match rules and leave the game in charge of combat. |
| [Rooms](net/README.md) | Keep authoritative state on the host. Send video and optional sound to the guests. Receive bounded menu gestures and button presses. |

The tested US WAD has SHA-256 `3edf8518c33ea03a04a0c519ae586a29e9b40a32327be72623277773ac88f680`. The uncompressed game executable matches the [decompilation reference](https://github.com/revvmp/pokemon-rumble-decomp/blob/cef1bf309a0260ee7cc03e735097499e779e6aca/README.md) at `ad1a59896d3ade6b2ac35c24faa578fb3cdf8c2e2d3a9040ba8784cd033053da`.

## Build and verify

From the repository root, prepare a clean browser build, then run these checks with Node 20+ and a C++17 compiler. Use `--runtime /path/to/pinned/checkout` for an existing LF checkout of the same revision. Use `--no-open` for a headless server or `--port 5187` to select a different local port.

```sh
python3 browser/serve.py --build-only
python3 browser/test_serve.py
node --test browser/{bootstrap,battle,game,catalog,arena,ui-sound,menu}/tests/*.test.mjs
node browser/battle/tests/native-parity.mjs
npm --prefix browser/net test
```

Some asset checks skip unless you set `RUMBLE_WPSE_APP` and `RUMBLE_WPSE_DOL` to your own local US v1 content 5 and uncompressed game executable. Normal play needs just the WAD. Set `CHROME_PATH` to the Chrome executable if Playwright does not find one. For the opt-in local WebRTC check use

```sh
RUMBLE_WAD="/path/to/your/game.wad" \
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
npm --prefix browser/net run test:live
```

On Apple silicon, run `python3 browser/serve.py --hd --build-only`, then use the same two environment variables with `npm --prefix browser/net run test:live:hd`. The [Mac builder](mac/build.py) checks the downloaded arm64 core against the tested SHA-256 digest before using it. A later nightly may differ. In that case the launcher refuses it and automatically uses Chrome in its place. An explicit `--hd` command stops on failure. The Mac audio bridge drains [libretro's per-frame audio callback](https://github.com/libretro/dolphin/blob/master/Source/Core/DolphinLibretro/Audio.cpp) independently of the number of pictures delivered.

The live test runs real game clients with signaling confined to the local test process. It switches from versus to co-op and checks guest recovery in both the private draft and the active co-op fight. It doesn't prove Internet reachability. The optional link tests use a simulated tunnel. Keep the runtime cache and stage under ignored `.player/`. Never commit games, saves, game caches, invite files, generated builds or private logs. See the runtime's [source and license notes](https://github.com/dougchansan/wasm-dolphin/blob/a907b37f3b9d9d81df68fa676adf6dc95035a1e3/cores/dolphin/README.md) before distributing any runtime build.
