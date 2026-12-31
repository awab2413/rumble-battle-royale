import { buildGuest } from './bundle.mjs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('../', import.meta.url))
const output = resolve(process.argv[2])
await buildGuest({
  html: resolve(here, 'index.html'),
  entry: resolve(here, 'guest.mjs'),
  css: ['lobby.css', 'style.css', 'controls/touch.css'].map(name => resolve(output, name)),
  outFile: resolve(output, 'guest-template.html'),
})
