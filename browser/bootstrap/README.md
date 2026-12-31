# Starting the US v1 match from a fresh profile

The battle worker calls `installFreshSlot` only after verifying the player's WAD and executable. It compares every byte it will replace against that executable in Wii memory. The original WAD and desktop save folder are untouched. The game can still display its saving indicator in the tab's disposable filesystem.

The addresses follow [the US v1 symbols](https://github.com/revvmp/pokemon-rumble-decomp/blob/cef1bf309a0260ee7cc03e735097499e779e6aca/config/wpse-v1/symbols.txt) and the game's own session flow.

1. Two input waits in the Wii Remote reminder expire after one frame. The initial display and loading animations still run.
2. Once the stock save manager creates its slots, [the session driver](https://github.com/revvmp/pokemon-rumble-decomp/blob/cef1bf309a0260ee7cc03e735097499e779e6aca/src/game/core/main.cpp#L984-L991) calls the replacement title routine at `0x80119460`. It assigns Wii Remote 1 and selects slot 0. It leaves the roster and flags alone if the slot already contains toys or recorded playtime.
3. On an empty slot the game thread calls the original vector allocation, record constructor and insertion methods. The 24 level-40 toys each use two moves from their own level-up row in the player's `WazaTableData.pkc`. Flags 1–5 and the first Terminal's map flag 8 skip the tutorial and power announcement.
4. [The game's normal session loader](https://github.com/revvmp/pokemon-rumble-decomp/blob/cef1bf309a0260ee7cc03e735097499e779e6aca/src/game/session/CGameSession.cpp#L489-L548) imports the team, initializes stats and enters the first Terminal. The mod's separate Terminal script opens multiplayer selection.

The installer returns a status reader. Stage 0 means the title has not run yet, 1 means the game thread has entered the routine, and 2 means it has returned the slot count. A fresh run should report 24. Verify the selector and arena independently.

`readArt` uses the local content archive to decode the title background and both logo layers into RGBA arrays in memory. The optional parity test compares those arrays with [the native decoder](../../src/assets.py).

## Optional draw pacing

Install `installPacing(heap, base, dol)` immediately after the title replacement and before the game loop runs. Its returned `setPeriod` function starts at 0, the original behavior. Periods 2, 3, 4 and 5 target 30, 40, 45 and 20 draws per 60 updates respectively. Automatic mode uses 0, 2 and 5. Use `setPeriod(0)` to reset the countdown and `setPeriod.stats()` to check hook visits and skipped draws.

At `0x8019dd7c` the hook can group a second update into [the original game loop](https://github.com/revvmp/pokemon-rumble-decomp/blob/cef1bf309a0260ee7cc03e735097499e779e6aca/src/game/core/GameLoop.cpp#L45-L84). It waits for the same video retrace as a normal frame before advancing input, sound and gameplay. Pauses, resynchronization and frames that already contain multiple updates use the original draw path. The timing tests simulate the retrace. To measure performance on a host, compare the rate of change of `gGameFrame` at `0x804b9108` with the number of draws over the last 60 updates at `0x804b9114`.

## Tests

Run the checks from the repository root with Node 20 or newer. Set `RUMBLE_WPSE_APP` to an existing local US v1 `00000005.app` to include the roster lookup and Python texture comparison.

```sh
node --test browser/bootstrap/tests/*.test.mjs
```
