import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, openBrowser } from './fixture.mjs'

async function start(t, touch = false) {
  const { root, url } = await fixture(t)
  const here = new URL('../../', import.meta.url)
  const html = await readFile(new URL('index.html', here), 'utf8')
  const lobby = (await readFile(new URL('../play.html', here), 'utf8')).split('<style>')[1].split('main{height:100vh')[0]
  for (const name of ['style.css', 'interface.mjs']) {
    await copyFile(new URL(name, here), join(root, name))
  }
  await writeFile(join(root, 'index.html'), html.replace('<!--GUEST_CSS-->',
    '<style>' + lobby + '</style><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="controls/touch.css">'))
  const browser = await openBrowser(t)
  const page = await browser.newPage({ hasTouch: touch })
  await page.goto(url)
  await page.evaluate(async () => {
    const { enter, paint } = await import('./interface.mjs')
    enter({ seat: 0, onMask() {}, control: action => { window.command = action } })
    const make = i => ({
      label: 'P' + (i + 1), alive: true, left: 3, shield: 0, cooldown: 0, energy: 180,
      picks: [], activeToy: { name: 'Test', hp: 150, maxHp: 150, moves: ['Test 1', 'Test 2'] },
    })
    window.state = { phase: 4, started: true, active: true, joined: 3, lives: 3, players: [0, 1, 2, 3].map(make) }
    window.show = data => paint(data, () => { window.paints = (window.paints || 0) + 1 })
    window.show(window.state)
  })
  return page
}

test('the desktop ring uses all available widescreen space without stretching or clipping the HUD', async t => {
  const page = await start(t)
  for (const [width, height] of [[1920, 1080], [1440, 900], [1280, 720], [2048, 864], [1024, 768]]) {
    await page.setViewportSize({ width, height })
    const box = await page.locator('#screen').boundingBox()
    const bar = await page.locator('#battleBar').boundingBox()
    assert.ok(Math.abs(box.width - Math.min(width, height * 16 / 9)) < 1)
    assert.ok(Math.abs(box.width / box.height - 16 / 9) < .001)
    assert.ok(box.x >= -.5 && box.y >= -.5 && box.y + box.height <= height + 1)
    assert.ok(bar.x >= 0 && bar.y >= box.y + .89 * box.height && bar.y + bar.height <= height + 1)
    assert.equal(await page.locator('#screen').evaluate(el => getComputedStyle(el).objectFit), 'fill')
  }
  assert.equal(await page.evaluate(() => {
    show(state)
    state.players[0].activeToy.hp--
    show(state)
    return paints
  }), 1)
  assert.equal(await page.locator('#myPower').textContent(), '149 / 150 HP')
  await page.evaluate(() => { state.players[0].shield = 30; show(state) })
  assert.equal(await page.evaluate(() => paints), 2)
  await page.keyboard.press('f')
  await page.waitForFunction(() => document.fullscreenElement?.tagName === 'MAIN')
  const stage = page.locator('#stage')
  const geometry = await stage.boundingBox()
  await page.mouse.move(500, 420)
  await page.waitForFunction(() => getComputedStyle(document.querySelector('footer')).opacity === '1')
  await page.waitForFunction(() => getComputedStyle(document.querySelector('footer')).opacity === '0')
  assert.deepEqual(await stage.boundingBox(), geometry)
  await page.locator('#reset').click()
  assert.equal(await page.evaluate(() => window.command), 'setup')
  await page.evaluate(() => show({ menus: ['team'], tall: 0 }))
  assert.equal(await page.locator('main.playing').count(), 0)
  assert.equal(await page.locator('#battleBar').isHidden(), true)
  await page.evaluate(() => show(state))
  assert.equal(await page.locator('#battleBar').isVisible(), true)
})

test('guard feedback redraws independently from HP and uses the current recharge time', async t => {
  const page = await start(t)
  const labels = await page.evaluate(() => {
    state.custom = true
    const p = state.players[0]
    p.cooldown = 90
    const samples = []
    for (const title of ['Perfect!', 'Guard 2', 'Open!']) {
      p.guard = { title, gold: title === 'Perfect!', open: title === 'Open!', fraction: .25 }
      show(state)
      const meter = document.querySelector('.gauges'), fill = meter.querySelector('i')
      samples.push([meter.querySelector('span').textContent, fill.className, fill.style.transform, paints])
    }
    return samples
  })
  assert.deepEqual(labels, [['PERFECT!', 'gold', 'scaleX(0.25)', 2],
    ['GUARD 2', '', 'scaleX(0.25)', 3], ['OPEN!', 'empty', 'scaleX(0.25)', 4]])
})

test('quick setup and the original party selector share the Wii widescreen frame', async t => {
  const page = await start(t)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => {
    state.players.forEach(p => { p.enabled = true })
    show({ ...state, phase: 0, cpus: 3, focus: 0 })
  })
  const setup = await page.locator('#stage').boundingBox()
  const options = await page.locator('#quickOptions').boundingBox()
  assert.ok(Math.abs(setup.width / setup.height - 16 / 9) < .001)
  assert.ok(Math.abs(options.width / options.height - 4 / 3) < .001)
  assert.ok(Math.abs(options.x + options.width / 2 - 720) < 1)
  await page.evaluate(() => show({ ...state, phase: 1 }))
  const game = await page.locator('#screen').boundingBox()
  const labels = await page.locator('#strip').boundingBox()
  assert.deepEqual(game, setup)
  // The native menu starts its four power cards a tenth of the way down.
  assert.ok(labels.y + labels.height <= game.y + game.height * .1)
  assert.equal(await page.locator('.pick:visible').count(), 4)
})

test('touch retains its controls, tall personal menu, and a wide guest picture', async t => {
  const page = await start(t, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { show({ menus: ['team'], tall: 1 }) })
  const menu = await page.locator('#stage').boundingBox()
  assert.ok(Math.abs(menu.width / menu.height - 416 / 696) < .001)
  await page.evaluate(() => {
    document.getElementById('screen').hidden = true
    document.getElementById('watch').hidden = false
    show(state)
  })
  for (const [width, height] of [[390, 844], [844, 390], [360, 640]]) {
    await page.setViewportSize({ width, height })
    const picture = await page.locator('#watch').boundingBox()
    assert.ok(picture.width > 310 && Math.abs(picture.width / picture.height - 16 / 9) < .002)
    assert.ok(await page.locator('#touch .rc-hit').first().isVisible())
    const footer = await page.locator('footer').boundingBox()
    assert.ok(footer.y + footer.height <= height + 1)
  }
})
