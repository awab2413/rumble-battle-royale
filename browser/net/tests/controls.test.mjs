import test from "node:test";
import assert from "node:assert/strict";
import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixture, openBrowser } from "./fixture.mjs";

async function controlsPage(t) {
  const { root, url } = await fixture(t);
  await writeFile(join(root, "index.html"), `<!DOCTYPE html>
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <link rel="stylesheet" href="./controls/touch.css">
    <style>body{margin:0;background:#101832}</style>
    <div id="touch"></div>
    <input type="text"><button id="outside">Menu</button><div contenteditable="true">Text</div>`);
  const browser = await openBrowser(t);
  const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 600 } });
  await page.goto(url);
  await page.evaluate(async () => {
    const { bindControls } = await import("./controls/index.mjs");
    window.pad = { mapping: "standard", connected: true, axes: [0, 0], buttons: [] };
    Object.defineProperty(navigator, "getGamepads", { value: () => [null, pad] });
    window.masks = [0];
    window.fullscreens = 0;
    window.controls = bindControls({
      onMask: value => masks.push(value), onFullscreen: () => fullscreens++,
      touchRoot: document.querySelector("#touch"),
    });
  });
  return page;
}

const mask = page => page.evaluate(() => masks.at(-1));
const waitForMask = (page, value) => page.waitForFunction(value => masks.at(-1) === value, value, { timeout: 3000 });

test("a phone can preview, page and tap the list without a stray selection", async t => {
  const { root, url } = await fixture(t);
  await copyFile(new URL("../../menu/inputs.mjs", import.meta.url), join(root, "inputs.mjs"));
  await writeFile(join(root, "index.html"), `<!doctype html>
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>body{margin:0}#menuPad{touch-action:none;height:480px}</style>
    <main data-controls="list"><div id="menuPad"></div><input hidden id="findToy"></main>`);
  const browser = await openBrowser(t);
  const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 568 } });
  await page.goto(url);
  await page.evaluate(async () => {
    const { bindMenu } = await import("./inputs.mjs");
    window.actions = [];
    bindMenu(({ kind, dir }) => actions.push(dir ? kind + dir : kind));
  });
  const session = await page.context().newCDPSession(page);
  const input = (type, x) => session.send("Input.dispatchTouchEvent", {
    type, touchPoints: x ? [{ id: 1, x, y: 140 }] : [],
  });
  await input("touchStart", 100);
  await page.waitForFunction(() => actions.length === 1, null, { timeout: 3000 });
  await input("touchEnd");
  for (const [from, to] of [[255, 70], [70, 255]]) {
    await input("touchStart", from);
    await input("touchMove", to);
    await input("touchEnd");
  }
  await input("touchStart", 160);
  await input("touchCancel");
  await page.touchscreen.tap(216, 140);
  assert.deepEqual(await page.evaluate(() => actions), ["hover", "page1", "page-1", "tap"]);
  await page.mouse.click(216, 140);
  assert.equal(await page.evaluate(() => actions.filter(kind => kind === "tap").length), 2);
});

test("keyboard and gamepad share masks, preserve shortcuts and release on focus changes", async t => {
  const page = await controlsPage(t);
  for (const [key, value] of Object.entries({
    w: 2, s: 1, d: 4, a: 8, ArrowLeft: 8, ArrowRight: 4, ArrowUp: 2, ArrowDown: 1,
    j: 256, x: 256, k: 512, z: 512, Enter: 16, r: 128, Space: 2048, Shift: 1024, c: 1024,
  })) {
    await page.keyboard.down(key);
    assert.equal(await mask(page), value, key);
    await page.keyboard.up(key);
    assert.equal(await mask(page), 0);
  }
  await page.keyboard.down("j");
  await page.keyboard.down("x");
  await page.keyboard.up("j");
  assert.equal(await mask(page), 256);
  await page.evaluate(() => {
    pad.axes = [-0.8, 0.8];
    pad.buttons[4] = { pressed: true };
    pad.buttons[5] = { pressed: true };
  });
  await waitForMask(page, 256 | 8 | 1 | 1024 | 2048);
  await page.keyboard.up("x");
  await waitForMask(page, 8 | 1 | 1024 | 2048);
  await page.evaluate(() => {
    pad.axes = [0.15, -0.08];
    pad.buttons = [];
  });
  await waitForMask(page, 0);
  await page.evaluate(() => { pad.buttons[0] = { pressed: true }; });
  await waitForMask(page, 256);
  await page.evaluate(() => { pad.connected = false; });
  await waitForMask(page, 0);
  await page.keyboard.press("f");
  await page.keyboard.press("Control+f");
  assert.equal(await page.evaluate(() => fullscreens), 1);
  await page.keyboard.down("a");
  await page.locator("input").focus();
  assert.equal(await mask(page), 0);
  await page.keyboard.up("a");
  const count = await page.evaluate(() => masks.length);
  await page.keyboard.type("wasdjkr f");
  assert.equal(await page.locator("input").inputValue(), "wasdjkr f");
  await page.locator("[contenteditable]").focus();
  await page.keyboard.press("x");
  await page.locator("#outside").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  assert.equal(await page.evaluate(() => masks.length), count);
  await page.evaluate(() => controls.press(128));
  assert.equal(await mask(page), 128);
  await waitForMask(page, 0);
  await page.keyboard.down("w");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  assert.equal(await mask(page), 0);
  await page.evaluate(() => controls.dispose());
  await page.keyboard.press("f");
  await page.keyboard.down("d");
  assert.equal(await mask(page), 0);
  assert.equal(await page.evaluate(() => fullscreens), 1);
  assert.equal(await page.locator("#touch > *").count(), 0);
});

test("touch panel stays on screen and accepts concurrent stick, attack, guard and cancellation", async t => {
  const page = await controlsPage(t);
  for (const [width, height] of [[280, 620], [320, 600], [390, 844], [526, 750], [544, 750], [840, 375]]) {
    await page.setViewportSize({ width, height });
    const boxes = await page.locator("#touch button, .rc-stick").evaluateAll(elements =>
      elements.map(element => element.getBoundingClientRect().toJSON()));
    assert.equal(boxes.length, 7);
    for (const box of boxes) {
      assert.ok(box.x >= 0 && box.right <= width && box.bottom <= (height < 500 ? 124 : 182));
      assert.ok(box.width >= 42 && box.height >= 42);
    }
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
      assert.ok(a.x >= b.right || a.y >= b.bottom || a.right <= b.x || a.bottom <= b.y);
    }
    if (process.env.ROOM_SCREENSHOTS) {
      await page.locator("#touch").screenshot({ path: join(process.env.ROOM_SCREENSHOTS, "controls-" + width + ".png") });
    }
  }
  await page.setViewportSize({ width: 375, height: 700 });
  const session = await page.context().newCDPSession(page);
  const input = (type, ...touchPoints) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
  const point = async (selector, id, x = 0.5, y = 0.5) => {
    const box = await page.locator(selector).boundingBox();
    return { id, x: box.x + box.width * x, y: box.y + box.height * y };
  };
  const stick = await point(".rc-stick", 1, 0.7, 0.3);
  const guard = await point('[data-mask="2048"]', 2);
  const attack = await point('[data-mask="256"]', 3);
  await input("touchStart", stick);
  await waitForMask(page, 2 | 4);
  await input("touchStart", stick, guard);
  await waitForMask(page, 2 | 4 | 2048);
  await input("touchStart", stick, guard, attack);
  await waitForMask(page, 2 | 4 | 2048 | 256);
  await input("touchMove", await point(".rc-stick", 1, 0.1), guard, attack);
  await waitForMask(page, 8 | 2048 | 256);
  await input("touchCancel");
  await waitForMask(page, 0);
  await page.locator('[data-mask="128"]').tap();
  assert.ok(await page.evaluate(() => masks.includes(128)));
  await waitForMask(page, 0);
  await page.locator('[data-mask="16"]').press("Enter");
  assert.equal(await mask(page), 16);
  await waitForMask(page, 0);
});
