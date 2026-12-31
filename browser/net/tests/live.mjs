// Opt in with RUMBLE_WAD and CHROME_PATH, then run npm run test:live from net.
// Requires the prepared browser build. No screenshots, traces or invites persist.
import test from "node:test";
import { access } from "node:fs/promises";
import { liveRoom } from "./live-fixture.mjs";

const { RUMBLE_WAD, CHROME_PATH } = process.env;
const hd = process.env.RUMBLE_HD === "1";
const skip = !RUMBLE_WAD || !CHROME_PATH ? "Set RUMBLE_WAD and CHROME_PATH to run the live game." : false;
const menuButton = (host, name) => host.locator("#menuPad").getByRole("button", { name, exact: true });

// File guests have a remote picture and a transparent input surface. Use the
// same pointer events as a player, including the real search box and ready key.
async function tap(page, x, y) {
  const pad = page.locator("#menuPad");
  await pad.waitFor();
  const { width, height } = await pad.boundingBox();
  await pad.click({ position: { x: x * width / 640, y: y * height / 480 } });
}

async function pick(guest, name) {
  await tap(guest, 103, 171);
  const search = guest.locator("#findToy");
  await search.fill(name);
  await tap(guest, 62, 150);
  await search.waitFor({ state: "hidden" });
}

// WebRTC can reduce resolution. Check the decoded aspect and a center crop
// against the current source, then check the host buffer size separately.
async function picture(page, { selector = "#watch", after = -1, like, unlike } = {}) {
  const result = await page.waitForFunction(({ selector, after, like, unlike, aspect }) => {
    const el = selector === "privateMenu" ? window.guestMenu : document.querySelector(selector);
    if (!el || el.hidden) return false;
    const video = el instanceof HTMLVideoElement;
    const count = video ? el.getVideoPlaybackQuality().totalVideoFrames : 0;
    if (video && (el.paused || el.readyState < 2 || count <= after)) return false;
    const w = video ? el.videoWidth : el.width, h = video ? el.videoHeight : el.height;
    if (!w || !h || (aspect && Math.abs(w / h - aspect) > .01)) return false;
    const thumb = document.createElement("canvas");
    thumb.width = 24;
    thumb.height = 18;
    const ctx = thumb.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(el, w * .1, h * .2, w * .8, h * .6, 0, 0, 24, 18);
    const rgb = Array.from(ctx.getImageData(0, 0, 24, 18).data).filter((_, i) => i % 4 !== 3);
    if (Math.max(...rgb) - Math.min(...rgb) < 45) return false;
    const difference = ref => rgb.reduce((sum, value, i) => sum + Math.abs(value - ref[i]), 0) / rgb.length;
    // The panels unfold over 155 ms. Wait for two matching source samples
    // before comparing the guest's decoded frame against a fixed reference.
    if (selector === "privateMenu") {
      const prior = window.lastMenuSample;
      window.lastMenuSample = rgb;
      if (!prior || difference(prior) > 5) return false;
      delete window.lastMenuSample;
    }
    if (like && difference(like) > 24) return false;
    if (unlike && difference(unlike) < 15) return false;
    return { rgb, count, w, h };
  }, { selector, after, like: like?.rgb, unlike: unlike?.rgb, aspect: like && like.w / like.h }, { polling: 100 });
  try { return await result.jsonValue(); }
  finally { await result.dispose(); }
}

async function inRing(page, species) {
  await page.waitForFunction(name => {
    const byId = id => document.getElementById(id);
    return !byId("meters").hidden && byId("menuPad").hidden &&
      byId("meters").querySelectorAll(".meter:not([hidden])").length === 2 &&
      byId("myToy").textContent.toLowerCase() === name.toLowerCase() &&
      /^[1-9]\d* \/ [1-9]\d* HP$/.test(byId("myPower").textContent);
  }, species, { timeout: 120000 });
}

test("shipped launcher and standalone guest play a private two-player battle and return to teams",
  { skip, timeout: 420000 }, async t => {
    let step = "checking the two input paths";
    try {
      await Promise.all([access(RUMBLE_WAD), access(CHROME_PATH)]);
      step = "opening the prepared launcher in Chrome";
      const room = await liveRoom(t, CHROME_PATH);
      const host = await room.host();
      const button = name => menuButton(host, name);
      // Only one guest is connected. Observe its private canvas without
      // changing the capture, sending extra data or saving a screenshot.
      await host.evaluate(() => {
        const capture = HTMLCanvasElement.prototype.captureStream;
        HTMLCanvasElement.prototype.captureStream = function(...args) {
          if (!this.isConnected) window.guestMenu = this;
          return capture.apply(this, args);
        };
      });
      if (hd) {
        // Observe the actual worklet queue. Only test for playback, never
        // record the player's sound or expose game data to the guest.
        await host.evaluate(async () => {
          const { openAudioPcmRing, snapshotAudioPcmRing, AUDIO_PCM_STATE_PREFILL } = await import("./src/audio-pcm-ring.js");
          const send = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function(message, ...rest) {
            if (message?.type === "worklet" && message.sab) {
              const ring = openAudioPcmRing(message.sab);
              window.isPlaying = () => snapshotAudioPcmRing(ring).consumedFrames > 24000 &&
                ring.samples.some(sample => sample !== 0);
              window.isWaitingForNextMatch = () => {
                const { epoch, epochAck, state, fillFrames } = snapshotAudioPcmRing(ring);
                return epoch === epochAck && state === AUDIO_PCM_STATE_PREFILL && fillFrames === 0;
              };
            }
            return send.call(this, message, ...rest);
          };
        });
      }
      step = "starting the US game and reaching the title screen";
      await host.locator("#file").setInputFiles(RUMBLE_WAD);
      await button("Battle Royale").waitFor({ timeout: 165000 });
      if (hd) await host.locator("#sound").click();
      step = "switching between the two free-for-all rule sets";
      await button("Survival Battle").click();
      await button("CPU Rivals").waitFor();
      await button("Back").click();
      await button("Battle Royale").click();
      await button("CPU Players").waitFor();
      await button("Choose Pokémon").click();
      await button("Change Pikachu move 2").waitFor();
      t.diagnostic("P1 reached My Team from the title and rules screens.");

      step = "creating the room and downloading a private invite";
      await host.locator("#room").click();
      await host.locator("#openOnline").click();
      const [file] = await Promise.all([
        host.waitForEvent("download"),
        host.getByRole("button", { name: "Save invite file" }).click(),
      ]);
      await host.locator("#network .close").click();
      step = "verifying the downloaded HTML and opening it in a fresh profile";
      const guest = await room.guest(file);
      if (await guest.locator("#file").count()) throw Error();
      await guest.evaluate(() => {
        const create = RTCPeerConnection.prototype.createDataChannel;
        RTCPeerConnection.prototype.createDataChannel = function(...args) {
          const channel = create.apply(this, args);
          // Only PeerJS initiates a channel from the guest. The host opens
          // the separate pad channel. Leave all negotiations unchanged.
          window.guestConnection = channel;
          return channel;
        };
      });
      step = "joining P2 through local PeerJS and receiving the personal menu video";
      await guest.getByRole("button", { name: "Join game" }).click();
      await button("Waiting for P2").waitFor();
      const initial = await picture(guest);
      const video = guest.locator("#watch");
      let stream = await video.evaluateHandle(v => v.srcObject);
      if (await guest.locator("#seat").textContent() !== "P2") throw Error();

      step = "rotating P2 into the tall menu and searching by number on touch";
      await guest.setViewportSize({ width: 390, height: 844 });
      await guest.locator("main.tall").waitFor();
      const box = await guest.locator("#menuPad").boundingBox();
      if (box.height < 550 || box.width < 315) throw Error();
      await guest.touchscreen.tap(box.x + 110 * box.width / 416, box.y + 184 * box.height / 696);
      const search = guest.locator("#findToy");
      await search.fill("150");
      await search.press("Enter");
      await search.waitFor({ state: "hidden" });
      await host.locator("main:not(.tall)").waitFor();
      await guest.setViewportSize({ width: 1280, height: 840 });
      await guest.locator("main:not(.tall)").waitFor();
      step = "picking Bulbasaur independently of P1";
      await pick(guest, "Bulbasaur");
      await button("Change Pikachu move 2").waitFor();
      step = "resuming the same private draft after losing the peer link";
      await guest.evaluate(() => guestConnection.close());
      await guest.waitForFunction(old => {
        const v = document.querySelector("#watch");
        return v.srcObject && v.srcObject !== old && !v.hidden && v.readyState >= 2;
      }, stream);
      await stream.dispose();
      stream = await video.evaluateHandle(v => v.srcObject);
      if (await guest.locator("#seat").textContent() !== "P2") throw Error();
      t.diagnostic("P2 rejoined automatically after losing the invitation connection.");
      await tap(guest, 461, 439);
      step = "waiting for P2 readiness and the native game checkpoint";
      await button("Start Battle!").waitFor({ timeout: 165000 });
      step = "matching P2's ready screen to the private menu canvas";
      const readyMenu = await picture(host, { selector: "privateMenu" });
      const selected = await picture(guest, { after: initial.count + 4, like: readyMenu });
      t.diagnostic("The standalone guest joined P2, edited the team and readied up.");

      step = "entering the real ring as Pikachu and Bulbasaur";
      await button("Start Battle!").click();
      await Promise.all([inRing(host, "Pikachu"), inRing(guest, "Bulbasaur")]);
      step = "matching guest video to the running host canvas";
      const game = await picture(host, { selector: "#screen" });
      const [width, height] = hd ? [1920, 1080] : [1280, 960];
      if (game.w !== width || game.h !== height) throw Error();
      const battle = await picture(guest, { after: selected.count + 5, like: game, unlike: selected });
      if (!await video.evaluate((v, original) => v.srcObject === original, stream)) throw Error();
      t.diagnostic(`Guest video matched the ring at ${battle.w}×${battle.h} after a ${initial.w}×${initial.h} menu.`);
      if (hd) {
        step = "checking that game sound reaches Chrome's audio worklet";
        await host.waitForFunction(() => window.isPlaying?.());
        t.diagnostic("The audio worklet consumed non-silent game audio.");
      }

      step = "checking P2's missed Protect and recharge on both screens";
      const checkGuard = async page => {
        for (const label of ["PROTECT!", "OPEN!", "GUARD 3"]) {
          await page.waitForFunction(expected => {
            const [p1, p2] = document.querySelectorAll("#meters .meter .gauges span:first-child");
            return p1?.textContent === "GUARD" && p2?.textContent === expected;
          }, label);
        }
      };
      await Promise.all([checkGuard(host), checkGuard(guest), guest.keyboard.press("Space", { delay: 100 })]);
      step = "returning both players to their private team menus";
      await host.locator("#reset").click();
      await button("Waiting for P2").waitFor({ timeout: 45000 });
      if (hd) {
        step = "draining the previous match's sound before the next battle";
        await host.waitForFunction(() => window.isWaitingForNextMatch?.());
      }
      step = "matching P2's restored team to the new private menu picture";
      await guest.locator("#menuPad").waitFor();
      const restored = await picture(host, { selector: "privateMenu" });
      await picture(guest, { after: battle.count + 4, like: restored, unlike: battle });
      if (!await video.evaluate((v, original) => v.srcObject === original, stream)) throw Error();
      await stream.dispose();
      step = "using the guest controls after reset";
      await tap(guest, 103, 171);
      await guest.locator("#findToy").waitFor();
      await button("Change Pikachu move 2").waitFor();
      step = "checking signaling isolation and browser errors";
      if (!room.isolated()) throw Error();
      t.diagnostic("P2 used Protect. Reset restored both menus and guest control on the same connection.");

      step = "switching the same party from PvP to co-op";
      await search.fill("Bulbasaur");
      await search.press("Enter");
      await search.waitFor({ state: "hidden" });
      await button("Back").click();
      await button("CPU Players").waitFor();
      await button("Back").click();
      await button("Co-op Survival").click();
      await button("Increase Boss").click();
      await button("Choose Pokémon").click();
      await button("Waiting for P2").waitFor();
      await tap(guest, 461, 439);
      await button("Start Battle!").click();
      await Promise.all([inRing(host, "Pikachu"), inRing(guest, "Bulbasaur")]);
      const wave = page => page.waitForFunction(() => {
        const objective = document.querySelector("#objective");
        return !objective.hidden && objective.textContent.includes("Wave 1 / 3");
      });
      await Promise.all([wave(host), wave(guest)]);
      step = "rejoining the active co-op fight in the same seat";
      const before = await video.evaluateHandle(v => v.srcObject);
      await guest.evaluate(() => guestConnection.close());
      await guest.waitForFunction(previous => {
        const v = document.querySelector("#watch");
        return v.srcObject && v.srcObject !== previous && !v.hidden && v.readyState >= 2;
      }, before);
      await before.dispose();
      await wave(guest);
      if (await guest.locator("#seat").textContent() !== "P2") throw Error();
      step = "returning from the co-op ring";
      await host.locator("#reset").click();
      await button("Waiting for P2").waitFor({ timeout: 45000 });
      await guest.locator("#menuPad").waitFor();
      if (!room.isolated()) throw Error();
      t.diagnostic("The same two players entered Co-op Survival. P2 rejoined mid-wave and both returned to teams.");
    } catch (error) {
      // Raw Playwright logs can contain the private invite, URLs and local paths.
      const reason = error.name === "TimeoutError" ? "Timed out" : "Live check failed";
      throw Error(reason + " while " + step + ".");
    }
  });
