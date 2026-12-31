# Browser battle rules

The host worker ports the desktop accelerator to a live WPSE01_01 session. The full menu adds balanced teams, original arena selection, co-op and competitive Survival, timed results and personal draft screens. Both the local Mac core and Chrome use these rules. It contains no game, save, or emulator.

## Full menu

The [room](../menu/lobby.mjs) accepts only input events from guests. The worker validates each complete draft in [teams.mjs](teams.mjs) while paused at the selector. It writes unused records with the chosen moves and calls the original menu via the controller. Everyone's teams persist in the menu between rounds. The worker restores a clean checkpoint and calls `restore({rematch: false})` after each full-menu battle. The native result must pause the map and stop the timer before the browser adds the winning toy to the actual dialog. A fresh host action accepts it.

### Move choices

All three modes use the same [draft rules](loadout.mjs). The US game supplies 271 playable forms across 257 species. The menu offers 363 moves and 11,376 valid fighter and move pairings. Each toy needs one attack that can finish a fight. A second, distinct move is optional. False Swipe requires a separate finisher.

The picker and worker exclude six direct or linked knockout moves. Explosion and Selfdestruct can win a one-life round before the user faints, so both are excluded. Protect and Detect would duplicate the dedicated guard. The shared draft omits the ally-only moves Aromatherapy, Heal Bell, Acupressure and Helping Hand so teams can switch modes without invalidating a loadout. Buffs that also affect their user, including Light Screen and Reflect, remain available.

The move panel uses the game's English effect text. Where the game has no text, the menu gives a short positioning tip based on the attack pattern. The speed label groups the move's base animation timings from the Wii data. Up to 35 updates is Fast, 36–70 is Normal and above 70 is Slow. Hit effects and movement can change the actual time between attacks.

Drafted CPU players use the range and animation timing of their active toy's moves. They switch to close attacks when a target moves into reach and wait through Guard before starting a fresh attack. Survival rivals use the original Wii AI.

### Timed Protect

The full menu passes `teamMode` to both the fresh slot and `Battle`. [Protect](protect.mjs) measures time in original controller updates. A tap grants 24 updates of cover. The first valid hit selects the result, including when several attacks arrive in one update.

| First contact | Feedback | When you can attack or sprint | Next guard, from press |
| --- | --- | --- | --- |
| Updates 1–9 | Gold spark and chime | Press again to end cover early, or wait for normal expiry | 120 updates |
| Updates 10–24 | Blue spark and bounce | 4 updates after expiry | 180 updates |
| No hit | Open! | 12 updates after expiry | 180 updates |

The game checks the attack before the hook records contact on that actor. Recovery limits actions, leaving walking, incoming damage and knockback to the game. A timing bonus never adds damage or stuns the attacker. Ongoing moves must finish before a shield can start. A press in the final six samples can carry through to the first eligible update.

The [effect code](guard-effects.mjs) builds three textures in a single temporary allocation on the game's title fiber. It redirects the in-memory Protect, Detect and unused test emitters for the custom roster. Rumble draws the bubble and directional sparks, follows the toy and handles the camera. The source archive stays untouched. Quick matches retain the desktop's one-second guard and five-second recharge.

## Quick selector and shared rules

1. Pass aligned `Uint8Array` views of MEM1 (24 MiB) and MEM2 (64 MiB), in native Wii byte order, to `inspectSelector({mem1, mem2})`. It reads the current map, multiplayer dialog and P1 list. It can run while the selector is opening.
2. Create `new Battle({mem1, mem2, scripts, names, moves})`. The optional `scripts` object maps `CPlayerPii`, `battle_02`, `battle_04`, `battle_06` and `battle_08` to the Wii virtual addresses of their PKC headers after the base PvP patches. The two name tables use numeric species and move IDs.
3. Call `restore()` on the initialized selector. Check for `installed`, `abilities`, exactly four `gates`, and at least 12 toys in `roster`. The selector hook redirects only the final choice to the intended party lead. The game retains ownership of the toy references. Each fresh boot can use different heap addresses.
4. Apply guest presence with `setGuests(mask)`. The host can call `configure(row, direction)` and `choose()` or navigate with the first controller. Pass four input masks to `step(pads)` once per emulated controller sample. Send the four returned masks to the original controller adapter. Shared memory accesses use aligned atomic words. The host remains responsible for synchronization across a complete frame.
5. Send `status()` to the HUD. It returns a plain object with match state, toy descriptions, health, remaining lives, shield and sprint meters. Keep the memory views and selector diagnostics local to the worker.
6. When `returning()` goes true, restore the private selector checkpoint in the core, then call `restore({rematch: true})`. This keeps the previous CPU mask and rejoins connected guests. A loading map, pause or KO alone cannot trigger a rematch.

The mode does no full-memory searches during play. With known script locations and a live selector it follows direct pointers. If a location is missing at restore, fallback discovery validates signatures before patching.

Two browser-specific details keep the shared game in charge of transitions.

- Enter queues confirmation until the original multiplayer dialog reports its ready state. The worker pulses + for six samples and retries every 36 samples until the game acknowledges it or the dialog closes. Fixtures without this dialog use the desktop timing.
- Losing a guest in selection releases the worker's reservations and sends K through the real controller. A locked guest needs separate cancellation and leave actions. Reusing a seat waits for the game to report the previous player has left. Once the game accepts the match, a disconnect cannot send the host back to selection.

## Local checks

From the repository root, run the synthetic JavaScript suite with Node 20 or newer.

```sh
node --test browser/battle/tests/*.test.mjs
```

An optional check uses a local C++17 compiler (`CXX` or `c++`). It builds the original accelerator headers against synthetic inputs, compares the selector and ability patches, and compares 2,000 four-player frames against the browser port.

```sh
node browser/battle/tests/native-parity.mjs
```

Both checks work without a WAD or save. They exercise the rules on constructed game objects. Use the [live browser test](../README.md#build-and-verify) to exercise the actual selector, arena and WebRTC guest.
