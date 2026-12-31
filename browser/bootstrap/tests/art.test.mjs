import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { readArt } from '../art.mjs'

test('missing title archives fail before texture decoding', () => {
  const data = Buffer.alloc(45)
  data.writeUInt32BE(0x55aa382d, 0)
  data.writeUInt32BE(32, 4)
  data.writeUInt32BE(1, 40)
  assert.throws(() => readArt(data), /Missing US title archive/)
})

// The optional local test compares the full RGBA planes, including transparent
// pixels. No textures or reference data are written to disk.
const app = process.env.RUMBLE_WPSE_APP
test('US menu textures match src/assets.py', { skip: !app && 'requires RUMBLE_WPSE_APP' }, () => {
  const art = readArt(readFileSync(app))
  const actual = {}
  for (const [key, { width, height, pixels }] of Object.entries(art)) {
    assert.ok(pixels instanceof Uint8ClampedArray)
    assert.equal(pixels.byteLength, width * height * 4)
    actual[key] = [width, height, createHash('sha256').update(pixels).digest('hex')]
  }
  const expected = execFileSync('python3', ['-B', '-c', `
import hashlib, json, sys
from pathlib import Path
import assets

files = dict(assets.archive(Path(sys.argv[1]).read_bytes()))
result = {}
for name, stems in [('title2d.arc.cx', ['title_back']), ('en_US/title2d.arc.cx', ['logo_fore', 'logo_mask'])]:
    textures = dict(assets.archive(assets.lzh(files[name])))
    for stem in stems:
        w, h, rgba = assets.rgba(textures['arc/timg/' + stem + '.tpl'])
        result[stem] = [w, h, hashlib.sha256(rgba).hexdigest()]
print(json.dumps(result))
`, resolve(app)], { cwd: new URL('../../../src/', import.meta.url), encoding: 'utf8' })
  assert.deepEqual(actual, JSON.parse(expected))
})
