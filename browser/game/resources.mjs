import { catalog, openModels, portraits } from '../catalog/index.mjs'
import { arenaPreviews } from '../catalog/arena-preview.mjs'
import { readSkin } from '../menu/skin.mjs'
import { readEffects } from '../ui-sound/index.mjs'
import { readArt } from '../bootstrap/art.mjs'

// Decode the host's own title, portraits, animation and menu resources once.
// Only rendered frames and match status are ever forwarded to remote guests.
export function menuResources(localFiles, dol, content, teamMode, post) {
  const art = readArt(localFiles)
  post({ type: 'rumble', art }, Object.values(art).map(texture => texture.pixels.buffer))
  const collection = teamMode ? catalog(content, localFiles, dol) : null
  if (teamMode) {
    const skin = readSkin(localFiles)
    for (const [map, preview] of Object.entries(arenaPreviews(localFiles))) {
      skin.tiles['stage_' + map] = preview
    }
    const atlas = portraits(localFiles, collection.fighters, dol)
    const effects = readEffects(localFiles)
    const buffers = [atlas, ...Object.values(skin.tiles), ...Object.values(skin.fonts)].map(layer => layer.pixels.buffer)
    // These decoded meshes are used to turn the highlighted toy on the
    // host's menu canvas. Only rendered video goes to the connected player.
    const models = collection.fighters.map(openModels(localFiles, dol))
    post({ type: 'rumble', skin, collection, atlas, effects, models }, buffers)
  }
  return collection
}
