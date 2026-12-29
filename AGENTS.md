# Helping a player set up Rumble Battle Royale

First determine whether the player wants to join a room or host one. A guest only needs the host's full private invite and a browser. Do not install the host for a guest.

## Hosting on Apple silicon

1. Check for an existing installation under `~/Games/Rumble Battle Royale`, an active local host on port 4324 and an existing Chrome tab. Reuse the existing installation if it works. Never replace a save or stop an active match to test.
2. Read README.md. Verify Apple silicon, a graphical login, Python 3.9+, Command Line Tools, Node 20+, npm, Homebrew jpeg-turbo, Chrome and Dolphin.app. Install missing dependencies as authorized. Cloudflared is needed only for online rooms.
3. Locate the player's own USA WPSE01 WAD and Dolphin user folder. Prefer their specified paths, then Downloads and Dolphin's standard user folder. The user folder must contain `Wii/title/00010001/57505345/content` and `Wii/title/00010001/57505345/data/savedata.bin`. Ask for missing inputs. Do not fetch the game, saves or keys. Do not upload personal files.
4. Run `python3 setup.py --wad "$WAD" --check` and then the same command without `--check`. Pass `--dolphin-user` and `--dolphin-app` for nonstandard locations. Keep the checkout separate from the installed game. If the installer rejects a new nightly, verify its source and obtain the player's approval before using an untested local core. Keep the digest check in place.
5. Confirm the installer reports that a random party and CPU entered the arena. Open the installed `Play Free-for-all.command` and verify the party-size row responds to the arrows. Restore the previous setting. Leave the host tab and Terminal open. Create a room only if requested. Share its invite privately with the host.
6. If the host has no compatible save, explain that they can join another host by invite. A GitHub clone alone cannot run this game.

## Development

The setup script stages the project under the selected destination's parent. The helper and generated headers live in the installed `.player/modes/accelerator` folder. Source changes take effect on a new build. The browser host uses play.html and accelerated.js. Guests use ui.html, common.js and relay/guest.js. Keep embedded host controls in sync with the guest controls. Run the setup tests before declaring a new core or patch compatible.

Commit only source, documentation and dependency metadata. Keep generated game data, logs, install folders and private invite links out of git.
