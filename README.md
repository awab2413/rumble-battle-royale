# Rumble Battle Royale

A fan-made free-for-all mod for the US WiiWare version of Pokémon Rumble. One Apple silicon Mac runs the original game in a silent Dolphin core. Up to four people share the arena through their browsers.

**Joining a friend?** Ask them to click **Create room → Copy invite link**. Open the full link in Chrome, click **Join game**, then press **R** for a random party or **J** to join the original Pokémon list. Guests need only a browser. The GitHub link contains the source. Each live match has a separate invite.

**Hosting your own match?** You need your own game, a compatible Dolphin save, and an Apple silicon Mac. This repository contains the mod, the browser controls and the installer. It includes no game, save, artwork, emulator binary or live room credentials.

## Set up with Codex

Paste this into Codex on the Mac that will host the game.

> Set up https://github.com/awab2413/rumble-battle-royale on this Mac. Read README.md and AGENTS.md. Check my local Dolphin installation, USA WPSE01 WAD and save. Keep my original files intact. Help me supply any missing prerequisites, run setup.py and verify the arena test passes. Open the installed Play Free-for-all.command and leave Chrome at Battle setup.

## Host requirements

- Apple silicon macOS with a graphical desktop, Chrome, Python 3.9 or newer and Xcode Command Line Tools.
- [Dolphin](https://dolphin-emu.org/download/) in Applications or ~/Applications. In Dolphin, install your USA WAD using **Tools → Install WAD**. Use your own saved progress that reaches the Terminal with multiplayer unlocked, at least 12 toys and enough distinct species for three-toy parties. Close Dolphin before setup.
- Keep the original WAD file. The tested US release has SHA-256 `3edf8518c33ea03a04a0c519ae586a29e9b40a32327be72623277773ac88f680`.
- Homebrew under `/opt/homebrew`, Node.js 20 or newer and jpeg-turbo. Online invites also need cloudflared.

## Manual installation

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

## How setup works

The installer builds outside this checkout. It copies the WAD and the title's save into a private folder, reads the installed title for names, artwork and patch offsets, and builds the C++ helper. It downloads the Apple silicon [Libretro Dolphin core](https://buildbot.libretro.com/nightly/apple/osx/arm64/latest/) and checks its digest against tested versions. It generates a new local selector snapshot and tests abilities, party selection, rematches and arena entry before installing. No room opens during setup.

**Compatibility is limited.** This is a version-specific mod. A fresh save has not been verified. Your available Pokémon depend on your save. The automatic tests cover the tested US build and selector layout. Hosting on Windows, Linux or Intel Macs is unsupported. Guests can use other devices.

- **Missing title or save** — Check for `Wii/title/00010001/57505345/content` and `data/savedata.bin` under the Dolphin user folder. Use Dolphin to import your own exported Wii save into a separate profile if needed. Back up existing progress before importing.
- **New core version** — Nightly builds change. If the digest is unknown, setup stops before running it. You can pass `--core "/path/to/dolphin_libretro.dylib"` for your own trusted Apple silicon Libretro Dolphin build. This skips the download and digest list. Compatibility tests still run.
- **Selector test failed** — Check your save opens into the Terminal and has a sufficient collection. The original save is left untouched. Share the failed step and sanitized console text when asking for help.
- **Already installed** — Open the installed launcher. To test an update, use `--destination` with a new empty path and launch from there. Run one host at a time.
- **Guest link stopped working** — Keep the host awake. Reloading or closing the host ends the room. Use **Retry room** or create a new room and share the new full link privately.

## Privacy and attribution

Anyone with the full invite can watch gameplay and use an open player slot. The host uses WebRTC where possible, with a temporary Cloudflare tunnel for signaling and fallback video and controls. The game and saves stay on the host. Never post a live invite, game file, save, generated patch data or snapshot to GitHub.

This unofficial project is unaffiliated with Nintendo, The Pokémon Company or Dolphin. The game and its assets belong to their respective owners. The [Libretro API header](accelerator/libretro.h) includes its license. See the [third-party notices](accelerator/notices), [Dolphin core source](https://github.com/libretro/dolphin) and [libjpeg-turbo](https://github.com/libjpeg-turbo/libjpeg-turbo).
