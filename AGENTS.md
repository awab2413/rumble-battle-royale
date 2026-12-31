# Helping a player set up Rumble Battle Royale

First determine whether the player wants to join a room or host one. A guest only needs the host's full private invite and a browser. Do not install the host for a guest.

## Hosting the browser edition

For the standalone browser host and custom team menu, follow [the browser guide](browser/README.md). Use Play Rumble.command or `python3 browser/serve.py --auto` to reuse the running game and prefer Mac acceleration on Apple silicon. For Chrome-only hosting use `python3 browser/serve.py`. Check for existing hosts on ports 5186 and 5188 before starting another one. The browser edition uses only the player's own US v1 WAD, selected on the host in Chrome. It needs neither Dolphin.app nor a saved game. It builds from source under browser/ into ignored .player/browser/. Do not put personal files in this directory. Rebuild with `python3 browser/serve.py --build-only` after source changes.

To require HD on Apple silicon, use `python3 browser/serve.py --hd` on port 5188. This runs the same mod with a verified local Mac core. The host sends the WAD over loopback to a temporary session. Keep the hash checks in place and keep this endpoint local. Rebuild with `python3 browser/serve.py --hd --build-only`. Reuse a running host and never interrupt an active game.

For either edition, keep invites and personal game data private. Do not fetch games, saves or keys. Create a room only if requested.

## Hosting the desktop edition on Apple silicon

1. Check for an existing installation under `~/Games/Rumble Battle Royale`, an active local host on port 4324 and an existing Chrome tab. Reuse the existing installation if it works. Never replace a save or stop an active match to test.
2. Read README.md. Verify Apple silicon, a graphical login, Python 3.9+, Command Line Tools, Node 20+, npm, Homebrew jpeg-turbo, Chrome and Dolphin.app. Install missing dependencies as authorized. Cloudflared is needed only for online rooms.
3. Locate the player's own USA WPSE01 WAD and Dolphin user folder. Prefer their specified paths, then Downloads and Dolphin's standard user folder. The user folder must contain `Wii/title/00010001/57505345/content` and `Wii/title/00010001/57505345/data/savedata.bin`. Ask for missing inputs. Do not fetch the game, saves or keys. Do not upload personal files.
4. Run `python3 setup.py --wad "$WAD" --check` and then the same command without `--check`. Pass `--dolphin-user` and `--dolphin-app` for nonstandard locations. Keep the checkout separate from the installed game. If the installer rejects a new nightly, verify its source and obtain the player's approval before using an untested local core. Keep the digest check in place.
5. Confirm the installer reports that a random party and CPU entered the arena. Open the installed `Play Free-for-all.command` and verify the party-size row responds to the arrows. Restore the previous setting. Leave the host tab and Terminal open. Create a room only if requested. Share its invite privately with the host.
6. If the host has no compatible save, use the browser edition or join a friend by invite. A GitHub clone alone cannot run this game.

## Desktop development

The setup script stages the project under the selected destination's parent. The helper and generated headers live in the installed `.player/modes/accelerator` folder. Source changes take effect on a new build. The browser host uses play.html and accelerated.js. Guests use ui.html, common.js and relay/guest.js. Keep embedded host controls in sync with the guest controls. Run the setup tests before declaring a new core or patch compatible.

Commit only source, documentation and dependency metadata. Keep generated game data, logs, install folders and private invite links out of git.
