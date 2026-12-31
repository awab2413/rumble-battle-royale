# Team picker data

The worker reads the host's verified US v1 game in memory. The catalog, textures, meshes and rendered previews belong to that session. Keep them out of source control and send guests only the rendered menu.

## Fighters and moves

`catalog(readContent(app), app, dol)` expects the bytes of the local `00000005.app` and the unpacked executable. It returns `{ fighters, moves }`. A fighter's `species` and zero-based `form` identify it. Its `icon` selects a portrait tile. Only forms with a model in the game archive appear. The US edition has 257 species and 14 additional forms.

The executable supplies species records, form offsets, sex, type, size category and model scale. The English message archive supplies labels. The script reader decodes literal property, move and learnset rows from `PiiPropData.pkc`, `WazaDescData.pkc` and `WazaTableData.pkc`. Fighter stats and stars describe the source species. The separate [roster builder](../bootstrap/roster.mjs) balances the actual match stats.

`fighter.moves` holds IDs from all level and tutor groups. Look up each by `move.id` in the catalog. IDs are sparse. `move.power` is the player attack value and `move.description` can be empty. Each fighter has a recommended `first` and `second`. These are mod choices based on attacks available by level 40, type match and coverage. Alternate forms favor their distinctive attacks. If no damaging move exists the picker uses the fallback in the fighter's own property row.

Validate every pick with `isLegal(book, { species, form, first, second })` inside the worker. Zero in the second slot means one move. Duplicates, missing primary moves, unknown forms and moves outside the fighter's list fail validation.

## Portraits

The original selector draws models offscreen. `portraits(app, fighters, dol)` builds a transparent RGBA atlas of the same models and textures. The origin of tile `i` is `(i % columns * size, Math.floor(i / columns) * size)`. The default tile size is 96 pixels.

`openModels(app, dol)` returns a reusable reader. Pass it a fighter and render the result with `portrait(model, size)` for a tight thumbnail. For a turning preview use `portrait(model, size, angleDegrees, elapsedMs)`. The last argument defaults to zero. The turntable keeps the camera scale fixed and looks down eight degrees to reveal details on the toy's back.

My Team uses `idlePortrait` from [portraits.mjs](portraits.mjs) at the game's camera angle. It fits the full idle motion once and reports the width needed to show spread wings. A separate worker caches one animation cycle for each reserve toy, shared across players.

The reader selects the same idle motion as `CPiiTex` from the host's `anim.brres`. It applies the species playback rate, samples CHR0 curves and uses the original joint hierarchy and skin weights. Like `CPii`, it keeps the model's own joint positions below the root. The CPU renderer uses linear texture sampling, cutouts and translucent overlays, the model's light and gloss textures, and a thin silhouette. Directional lighting is approximate. The in-game engine handles all match animation and effects.

## Arena previews

`arenaPreviews(app, width = 448)` in [arena-preview.mjs](arena-preview.mjs) returns one RGBA image per [arena map number](../arena/index.mjs). Each image has `width`, `height` and a transferable `pixels` array. Pass an even width between 128 and 768 for a 2∶1 preview.

The game's four minimaps are identical. The preview instead projects the original ring, posts, ropes and floor markings from each stage's ground model. The background and lighting approximate the animated scene using local textures. The menu's terrain labels describe what surrounds each ring.

| Rank | Map | Terrain |
| --- | --- | --- |
| C | 2 | Water |
| B | 8 | Sand |
| A | 6 | Lava |
| S | 4 | Sky |

## Checks

Run `node --test browser/catalog/tests/*.test.mjs` from the repository root. Synthetic fixtures cover the parsers, pick validation and rasterizer. Set `RUMBLE_WPSE_APP` to the local US v1 `00000005.app` to test the four arena previews. Also set `RUMBLE_WPSE_DOL` to the unpacked executable to include every fighter, legal move, shared texture, atlas tile and 12 animated preview angles per model.
