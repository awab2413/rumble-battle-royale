# Custom battle arenas

These are in-memory changes to the player's US WPSE01 v1 scripts. The game still loads its own geometry, collision, camera, fighter models, attacks and enemy AI.

## Match rules

Each custom round starts at 60 seconds. If nobody has won, the native timer adds 50 seconds once. The final check runs after ordinary knockouts and reserve checks. A surviving native rival at the deadline means no player wins. Otherwise the player with the most toys left wins. Equal counts go to the higher fraction of current HP, with a pending reserve counted once at full HP. An exact tie uses the existing private KO result. The Wii script returns to the Terminal without the campaign reward sequence.

The worker samples the leader during the last five seconds. It publishes one aligned seat number to the stage script only when the leader changes. At a genuine timeout, the Wii message and browser result both use the last published score. This can miss an HP change on the final tick. The default score is a draw.

A knockout can also stop the clock at zero. The browser checks the remaining fighters when the timer stops, following the same order as the Wii stage. Zero players left means a loss or draw, even with rivals present. One player left with no rivals wins. Neither case consumes the earlier timeout score. A rival still in its KO animation counts toward the deadline until the game releases it.

When the last two toys have no reserves, recoil can turn a winning hit into a double knockout. After the fight pauses, the stage waits 32 game updates and checks the last actor's HP again before announcing a winner. A team with a spare toy still wins if the attacker faints. A genuine time limit keeps its published score.

In rival rounds, the original first wave chooses species, moves and positions from two spawn lists with 11 and 8 entries. Later waves, campaign time pickups and campaign clear events are disabled. The first wave generally draws near the lower end of the level range. Each rank raises the minimum level and HP multiplier for native rivals. Their HP gets a further 1.1×, 1.2× or 1.3× for two, three or four controller seats. The stock enemy counter includes a defeated rival until its KO animation releases the object. The separate browser party HUD replaces the shared campaign lives.

For more variety the host can pass `pools: rivalPools()` with the match rules. This draws two different sources from the six normal stages in the chosen rank. The native picker fills the same 32-entry table for the outer spawn group, then refills it for the inner group. It keeps the stock row exclusions, weights and random selection with replacement, so duplicates can occur. Omitting `pools` keeps both groups on the original first source. The browser never supplies an arbitrary species, model or opponent move.

Normal incoming player damage uses the rank B factor of 0.28 on all four custom maps. This leaves special move effects, type interactions, guard, attack timing and each species' stats in the game's hands. Equal displayed Power does not guarantee equal damage.

All four arenas use the same [custom move choices](../battle/README.md#move-choices). The 363 draftable moves give 11,376 legal fighter and move pairings. Native Survival rivals still receive their own attacks from the game.

## Integration

Register `CEnemyPii: []` alongside the existing base patches so the worker knows the enemy script address. At the restored selector call `configureArena(mem, scripts, { map, rivals })`. The returned full destination ID is suitable for direct entry. Calling the same function without rules restores the baseline scripts. Keep the classic flow separate.

| Arena asset | Normal rank | Map ID | Survival rival levels | Rival HP |
| --- | --- | --- | --- | --- |
| 02 | C | `0x00010702` | 36–40 | 1.5× |
| 08 | B | `0x00020702` | 37–40 | 1.65× |
| 06 | A | `0x00030702` | 38–40 | 1.8× |
| 04 | S | `0x00040702` | 39–40 | 2× |

All four have the same low 16 bits. Use the full map ID to distinguish them.

Create one `ArenaClock(mem, scripts, map)` per custom match. After each `party.step(active)`, call `setLastReserveGate(mem, scripts, map, party.bench.some(Boolean))` for rival matches, then `clock.step(party)`. Publish `clock.status()` to the HUD. It returns null until the timer starts and then exposes seconds, overtime, expired and winner. Winner 0 means no winning seat at time expiry. Keep the personal-data pointers from `readRivals(mem)` inside the local worker.

## Verification

Run `node --test browser/arena/tests/*.test.mjs` from the repository root. To include the in-memory archive check, set `RUMBLE_WPSE_APP` to the player's extracted `00000005.app`. The test verifies four maps, 24 round configurations and all 36 source pairs on each map with byte-exact rollback. The script tests simulate the changed branches with stubbed engine calls. Live checks should also cover a solo bench swap, a last-second KO, an overtime tie, surviving enemies, and a rematch on a different rank.
