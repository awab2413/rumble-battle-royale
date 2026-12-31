# Rumble Battle Royale

Play the original US WiiWare version of Pokémon Rumble with friends online. Fight each other or take on a boss together. One host runs the game. Up to three friends can join in a browser.

## Play in Chrome

**Hosting?** On a Mac, double-click [Play Rumble.command](Play%20Rumble.command). On other computers run `python3 browser/serve.py --auto`. Leave the launcher open and select your own US v1 WiiWare WAD in Chrome. No save or Dolphin app is needed. The first build needs Python 3.9+, Git, Node.js 20+, npm and internet access.

The launcher reuses your running host. On Apple silicon it prefers a verified local helper for 1080p play. Elsewhere, or if the helper cannot be built, Chrome runs the game directly. Both use the same menus, controls and match rules.

**Joining?** Open the full private invite link or save the host's HTML invitation and open it in Chrome. Click **Join game**. Guests need only a browser. If the URL begins with `127.0.0.1`, ask the host for a **Play online** invite instead.

| Mode | How to win |
| --- | --- |
| **Battle Royale** | Be the last team standing. Fill empty seats with CPU teams if you like. |
| **Co-op Survival** | Clear three waves together, then beat Mewtwo, Dialga, Palkia or Giratina. Your attacks pass harmlessly through your teammates. |
| **Survival Battle** | Outlast your friends and defeat the 8, 12 or 19 wild rivals in the ring. |

1. Choose a mode, one to three lives and one of four original arenas. For a first co-op run, try three lives on the water arena. Each player brings their own team, and the number of rivals scales with the party.
2. Choose **Invite Friends → Play online**. **Save invite file** works with no extra tools. **Create link → Copy link** is also available when the launcher finds cloudflared. Only choosing **Create link** opens a temporary public guest page. Keep invitations private and close the room after playing.
3. Build a team from the original roster, pick up to two moves per Pokémon, or use the suggested defaults. Everyone gets 700 Power for drafted toys. Guests press **Ready!** and P1 starts the match.
4. Move with WASD or arrows. Use J and K to attack, Space to guard and Shift to sprint. Press F for fullscreen. Use the speaker button for sound and **?** for help. The next toy takes over after a knockout.

**Protect** covers you for 0.4 seconds. Tap Space just before impact to earn a gold flash. Press J or K to counter immediately, or start a sprint to escape. A blue spark means you blocked the hit and have to wait for the shield to drop. If your opponent guards too early and blocks nothing, you have 0.2 seconds to punish the miss.

Read the [browser guide](browser/README.md) for full controls, rules, privacy, performance and tests. Leave games, saves, art and runtime binaries out of the source tree.

## Desktop edition

The original Apple silicon installation below uses a local Dolphin core with a private copy of your existing save. It has its own launcher, rooms and selection rules. Use this route if you want to play with a saved collection.

### Set up with Codex

Paste this into Codex on the Mac that will host the game.

> Set up https://github.com/awab2413/rumble-battle-royale on this Mac. Read README.md and AGENTS.md. Check my local Dolphin installation, USA WPSE01 WAD and save. Keep my original files intact. Help me supply any missing prerequisites, run setup.py and verify the arena test passes. Open the installed Play Free-for-all.command and leave Chrome at Battle setup.

### Host requirements

- Apple silicon macOS with a graphical desktop, Chrome, Python 3.9 or newer and Xcode Command Line Tools.
- [Dolphin](https://dolphin-emu.org/download/) in Applications or ~/Applications. In Dolphin, install your USA WAD using **Tools → Install WAD**. Use your own saved progress that reaches the Terminal with multiplayer unlocked, at least 12 toys and enough distinct species for three-toy parties. Close Dolphin before setup.
- Keep the original WAD file. The tested US release has SHA-256 `3edf8518c33ea03a04a0c519ae586a29e9b40a32327be72623277773ac88f680`.
- Homebrew under `/opt/homebrew`, Node.js 20 or newer and jpeg-turbo. Online invites also need cloudflared.

### Manual installation

From a Terminal on the host Mac, install missing dependencies and clone the source.

```sh
brew install node jpeg-turbo cloudflared
git clone https://github.com/awab2413/rumble-battle-royale.git
cd rumble-battle-royale
```

Set the WAD path to your own file. If Dolphin uses a custom user folder, add `--dolphin-user "/path/to/folder"` to both Python commands. Point it at the folder containing `Wii`. The default is `~/Library/Application Support/Dolphin`.

```sh
WAD="$HOME/Downloads/Pokemon Rumble (USA) (WiiWare).wad"
python3 setup.py --wad "$WAD" --check
python3 setup.py --wad "$WAD"
open "$HOME/Games/Rumble Battle Royale/Play Free-for-all.command"
```

Keep the launcher's Terminal window and Chrome tab open. Use [the host page](http://127.0.0.1:4324/) on the same Mac. Choose **Party size** and **CPU opponents**, then press **J**. Leave an open slot for each friend. Once everyone has chosen, P1 presses **Enter**.

| Control | Action |
| --- | --- |
| WASD or arrows | Move or browse |
| J / K | Confirm or undo a pick, attack during battle |
| R or Random Party | Draw or reroll your whole party from the available collection |
| Space | Protect for one second, with five seconds between uses |
| Shift | Sprint. An empty meter must refill fully |
| Enter | Start when ready |
| F | Fullscreen |

A knockout brings in the next Pokémon in selection order. The last party standing wins. Press **J** after the result for another round. CPUs choose again each round. See [playing instructions](PLAYING.txt) and [guest networking](relay/README.md).

### How setup works

The installer builds outside this checkout. It copies the WAD and the title's save into a private folder, reads the installed title for names, artwork and patch offsets, and builds the C++ helper. It downloads the Apple silicon [Libretro Dolphin core](https://buildbot.libretro.com/nightly/apple/osx/arm64/latest/) and checks its digest against tested versions. It generates a new local selector snapshot and tests abilities, party selection, rematches and arena entry before installing. No room opens during setup.

**Compatibility is limited.** This is a version-specific mod. A fresh save has not been verified. Your available Pokémon depend on your save. The automatic tests cover the tested US build and selector layout. Hosting on Windows, Linux or Intel Macs is unsupported. Guests can use other devices.

- **Missing title or save** — Check for `Wii/title/00010001/57505345/content` and `data/savedata.bin` under the Dolphin user folder. Use Dolphin to import your own exported Wii save into a separate profile if needed. Back up existing progress before importing.
- **New core version** — Nightly builds change. If the digest is unknown, setup stops before running it. You can pass `--core "/path/to/dolphin_libretro.dylib"` for your own trusted Apple silicon Libretro Dolphin build. This skips the download and digest list. Compatibility tests still run.
- **Selector test failed** — Check your save opens into the Terminal and has a sufficient collection. The original save is left untouched. Share the failed step and sanitized console text when asking for help.
- **Already installed** — Open the installed launcher. To test an update, use `--destination` with a new empty path and launch from there. Run one host at a time.
- **Guest link stopped working** — Keep the host awake. Reloading or closing the host ends the room. Use **Retry room** or create a new room and share the new full link privately.

### Privacy and attribution

Anyone with the full invite can watch gameplay and use an open player slot. The host uses WebRTC where possible, with a temporary Cloudflare tunnel for signaling and fallback video and controls. The game and saves stay on the host. Never post a live invite, game file, save, generated patch data or snapshot to GitHub.

This unofficial project is unaffiliated with Nintendo, The Pokémon Company or Dolphin. The game and its assets belong to their respective owners. The [Libretro API header](accelerator/libretro.h) includes its license. See the [third-party notices](accelerator/notices), [Dolphin core source](https://github.com/libretro/dolphin) and [libjpeg-turbo](https://github.com/libjpeg-turbo/libjpeg-turbo).
