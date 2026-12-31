import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { join as pathJoin } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { fixture, openBrowser } from "./fixture.mjs";
import { buildGuest } from "../bundle.mjs";
import { readInvite } from "../rooms.js";
import { SOCKET_PATH } from "../wire.js";

// Local signaling only. PeerJS and both real Chrome RTCPeerConnection pairs run
// unmodified, without registering a public room or reaching an external STUN server.
async function signaling(t) {
  const broker = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise(resolve => broker.once("listening", resolve));
  t.after(() => broker.close());
  const clients = new Map();
  broker.on("connection", (ws, req) => {
    const id = new URL(req.url, "http://127.0.0.1").searchParams.get("id");
    clients.set(id, ws);
    ws.send(JSON.stringify({ type: "OPEN" }));
    ws.on("close", () => clients.delete(id));
    ws.on("message", raw => {
      const message = JSON.parse(raw);
      if (message.type === "HEARTBEAT") return;
      clients.get(message.dst)?.send(JSON.stringify({ ...message, src: id }));
    });
  });
  return { host: "127.0.0.1", port: broker.address().port, secure: false };
}

async function openPage(browser, url, peerOptions) {
  const page = await browser.newPage();
  page.on("pageerror", error => assert.fail(error.message));
  await page.route("**/*", route => {
    if (new URL(route.request().url()).hostname !== "127.0.0.1") return route.abort();
    return route.continue();
  });
  await page.goto(url);
  await page.evaluate(async peerOptions => {
    window.net = await import("./net/rooms.js");
    window.options = { iceServers: [], peerOptions };
    window.canvas = document.querySelector("canvas");
    window.video = document.querySelector("video");
    window.routes = [];
    window.pads = [0, 0, 0, 0];
    window.latency = [];
    window.states = [];
    window.seatMask = 0;
    window.frames = 0;
    window.closedReason = "";
  }, peerOptions);
  return page;
}

async function hostRoom(host, transport, blockedMask) {
  return host.evaluate(async ({ transport, blockedMask }) => {
    const context = canvas.getContext("2d");
    let frame = 0;
    setInterval(() => {
      context.fillStyle = "rgb(" + (frame++ % 200) + ",140,40)";
      context.fillRect(0, 0, 320, 180);
    }, 33);
    const audio = new AudioContext();
    window.audioTrack = audio.createMediaStreamDestination().stream.getAudioTracks()[0];
    window.room = await net.createRoom({
      canvas, audioTrack, blockedMask, transport, ...options,
      onPad: (seat, mask) => { pads[seat] = mask; },
      onSeats: (mask, players) => { window.seatMask = mask; window.players = players; },
      onClose: reason => { window.closedReason = reason; },
    });
    room.broadcast({ roster: "r".repeat(25000), phase: 1 });
    return room.url;
  }, { transport, blockedMask });
}

async function join(page, noRTC = false) {
  return page.evaluate(async noRTC => {
    const { bindControls } = await import("./controls/index.mjs");
    if (noRTC) window.RTCPeerConnection = undefined;
    window.guest = await net.joinRoom({
      video, canvas, ...options,
      onRoute: route => { routes.push(route); },
      onState: state => { states.push([state.roster.length, state.phase]); },
      onSeat: seat => { window.seat = seat; },
      onLatency: ms => latency.push(ms),
      onClose: reason => { window.closedReason = reason; window.controls?.dispose(); },
    });
    const count = () => { window.frames++; video.requestVideoFrameCallback(count); };
    video.requestVideoFrameCallback(count);
    window.controls = bindControls({ onMask: guest.send });
    document.querySelector("button").onclick = () => { video.muted = false; video.play(); };
    return guest.seat;
  }, noRTC);
}

async function wait(page, fn, arg) {
  try { await page.waitForFunction(fn, arg, { timeout: 10000 }); }
  catch (error) {
    const details = await page.evaluate(() => ({
      frames, routes, latency, states, seatMask, pads, closedReason, colors: window.colors,
      videoTracks: video.srcObject?.getTracks().map(track => track.kind) || [],
    }));
    throw Error(String(fn) + " timed out. " + JSON.stringify(details), { cause: error });
  }
}

for (const transport of ["auto", "peer"]) {
  test(transport + " rooms carry game media, HUD, input and reconnects", { timeout: 90000 }, async t => {
    const { url } = await fixture(t);
    const peerOptions = transport === "peer" ? await signaling(t) : undefined;
    const browser = await openBrowser(t);
    const host = await openPage(browser, url, peerOptions);
    assert.ok(await host.evaluate(() => crossOriginIsolated));
    const invite = await hostRoom(host, transport, 4);
    assert.equal(await host.evaluate(() => room.transport), transport === "auto" ? "socket" : "peer");
    const first = await openPage(browser, invite, peerOptions);
    assert.equal(await join(first), 1);
    await wait(first, () => routes.at(-1) === "direct" && frames >= 3 && latency.length && states.length);
    assert.deepEqual(await first.evaluate(() => states), [[25000, 1]]);
    assert.ok(await first.evaluate(() => video.muted && !video.hidden && canvas.hidden &&
      video.srcObject.getAudioTracks().length === 1 && video.videoWidth === 320));
    await first.locator("button").click();
    assert.ok(await first.evaluate(() => !video.muted && !video.paused));
    await first.keyboard.down("r");
    await wait(host, () => pads[1] === 128);
    await first.keyboard.up("r");
    await wait(host, () => pads[1] === 0);
    const second = await openPage(browser, invite, peerOptions);
    assert.equal(await join(second), 3);
    await host.evaluate(() => room.setBlocked(0));
    const third = await openPage(browser, invite, peerOptions);
    assert.equal(await join(third, transport === "auto"), 2);
    await wait(host, () => seatMask === 14);
    await wait(second, () => routes.at(-1) === "direct" && frames >= 3);
    if (transport === "auto") {
      await wait(third, () => routes.at(-1) === "relay" && !canvas.hidden &&
        canvas.getContext("2d").getImageData(2, 2, 1, 1).data[1] > 100);
    } else {
      await wait(third, () => routes.at(-1) === "direct" && frames >= 3);
    }
    await third.keyboard.down("a");
    await wait(host, () => pads[2] === 8 && pads[1] === 0 && pads[3] === 0);
    await third.evaluate(() => guest.send(8191));
    await wait(host, () => pads[2] === 8191 && pads[1] === 0 && pads[3] === 0);
    await third.evaluate(() => window.dispatchEvent(new Event("blur")));
    await wait(host, () => pads[2] === 0);
    await host.evaluate(() => room.broadcast({ phase: 2, roster: "é".repeat(30000) }));
    await assert.rejects(host.evaluate(() => room.broadcast({ roster: "é".repeat(33000) })), /64 KiB/);
    for (const page of [first, second, third]) {
      await wait(page, () => states.length === 2 && latency.length > 0);
      assert.deepEqual(await page.evaluate(() => states.at(-1)), [30000, 2]);
      const ms = await page.evaluate(() => latency.at(-1));
      assert.ok(Number.isFinite(ms) && ms >= 0 && ms < 3000);
      t.diagnostic("P" + (1 + await page.evaluate(() => seat)) + " " +
        await page.evaluate(() => routes.at(-1)) + " localhost RTT " + ms + " ms");
    }
    const excess = await openPage(browser, invite, peerOptions);
    await assert.rejects(join(excess), /Room full/);
    await excess.close();
    await second.evaluate(() => guest.send(128));
    await wait(host, () => pads[3] === 128);
    await second.evaluate(() => guest.close());
    await wait(host, () => seatMask === 6 && pads[3] === 0);
    await first.close();
    await wait(host, () => seatMask === 4);
    assert.equal(await join(second), 3); // prefer the previous seat even with P2 open
    await wait(host, () => seatMask === 12);
    await host.evaluate(() => room.close());
    await wait(third, () => Boolean(closedReason));
    await wait(second, () => Boolean(closedReason));
    assert.equal(await host.evaluate(() => audioTrack.readyState), "live");
  });
}

async function personalViews(t, transport) {
  const { url } = await fixture(t);
  const peerOptions = transport === "peer" ? await signaling(t) : undefined;
  const browser = await openBrowser(t);
  const host = await openPage(browser, url, peerOptions);
  const invite = await host.evaluate(async transport => {
    window.events = [];
    window.captures = [];
    window.shared = [];
    window.withSound = false;
    const audio = new AudioContext();
    window.audioTracks = [0, 1].map(() => audio.createMediaStreamDestination().stream.getAudioTracks()[0]);
    const capture = HTMLCanvasElement.prototype.captureStream;
    HTMLCanvasElement.prototype.captureStream = function(rate) {
      const stream = capture.call(this, rate);
      captures.push({ rate, track: stream.getVideoTracks()[0] });
      return stream;
    };
    const addTrack = RTCPeerConnection.prototype.addTrack;
    RTCPeerConnection.prototype.addTrack = function(...args) {
      window.firstPeer ??= this;
      return addTrack.apply(this, args);
    };
    window.hasSound = index => firstPeer.getSenders().some(sender => sender.track === audioTracks[index]);
    const menus = {};
    const paint = (surface, color) => {
      const ctx = surface.getContext("2d");
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, surface.width, surface.height);
    };
    setInterval(() => paint(canvas, "#fff"), 33);
    window.room = await net.createRoom({
      canvas, audioTrack: audioTracks[0], transport, ...options,
      onSeats(mask, players) {
        for (const { seat } of players) {
          if (menus[seat]) continue;
          const surface = menus[seat] = document.createElement("canvas");
          surface.width = 1280;
          surface.height = 960;
          paint(surface, ["", "#f00", "#0f0", "#ff0"][seat]); // initially static
        }
      },
      sourceForSeat: seat => shared.includes(seat) ? null :
        { canvas: menus[seat], audioTrack: withSound ? audioTracks[1] : undefined },
      onMenu: (seat, event) => events.push({ seat, event }),
    });
    return room.url;
  }, transport);
  const pages = [];
  for (const seat of [1, 2, 3]) {
    const page = await openPage(browser, invite, peerOptions);
    pages.push(page);
    await page.evaluate(() => {
      window.colors = [];
      const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      function sample(source) {
        context.drawImage(source, 0, 0, 1, 1);
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        const color = (r > 160) + 2 * (g > 160) + 4 * (b > 160);
        if (colors.at(-1) !== color) colors.push(color);
      }
      const bitmap = window.createImageBitmap;
      window.createImageBitmap = async blob => {
        const frame = await bitmap(blob);
        sample(frame);
        return frame;
      };
      function frame() { sample(video); video.requestVideoFrameCallback(frame); }
      video.requestVideoFrameCallback(frame);
    });
    const noRTC = transport === "socket" && seat !== 1;
    assert.equal(await join(page, noRTC), seat);
    await wait(page, route => routes.at(-1) === route && colors.at(-1) === seat, noRTC ? "relay" : "direct");
    if (seat === 1) assert.equal(await page.evaluate(() => video.videoWidth), 1280);
    await page.evaluate(() => guest.menu({ kind: "tap", x: seat, y: 479 }));
  }
  await wait(host, () => events.length === 3);
  assert.deepEqual(await host.evaluate(() => events.map(e => [e.seat, e.event.x]).sort()), [[1, 1], [2, 2], [3, 3]]);
  await pages[0].evaluate(() => { window.original = video.srcObject; });
  await host.evaluate(async () => {
    await room.refreshSources();
    window.withSound = true;
    await room.refreshSources();
  });
  assert.ok(await host.evaluate(() => hasSound(1)));
  assert.deepEqual(await host.evaluate(() => captures.map(c => c.rate)), [60, 30, 30, 30]);
  async function switchTo(seats) {
    await host.evaluate(async value => { window.shared = value; await room.refreshSources(); }, seats);
    await Promise.all(pages.map(page => wait(page, seats =>
      colors.at(-1) === (seats.includes(seat) ? 7 : seat), seats)));
  }
  await switchTo([1, 2]); // mixed private and public JPEG recipients
  assert.ok(await host.evaluate(() => hasSound(0)));
  await switchTo([1, 2, 3]);
  assert.ok(await host.evaluate(() => captures.slice(1).every(({ track }) => track.readyState === "ended")));
  await switchTo([]);
  assert.ok(await pages[0].evaluate(() => original === video.srcObject && routes.length === 1));
  for (const page of pages) {
    assert.deepEqual(await page.evaluate(() => colors), await page.evaluate(() => [seat, 7, seat]));
  }
  await host.evaluate(() => room.close());
  assert.ok(await host.evaluate(() => captures.every(({ track }) => track.readyState === "ended") &&
    audioTracks.every(track => track.readyState === "live")));
}

for (const transport of ["socket", "peer"]) {
  test(transport + " guests see their own menus and the shared game on the same link",
    { timeout: 45000 }, t => personalViews(t, transport));
}

test("host expires held input when snapshots stop and ignores stale input", { timeout: 30000 }, async t => {
  const { url } = await fixture(t);
  const browser = await openBrowser(t);
  const host = await openPage(browser, url);
  const invite = readInvite(await hostRoom(host, "socket", 0));
  const socket = new WebSocket(new URL(SOCKET_PATH, url.replace("http:", "ws:")), { origin: new URL(url).origin });
  t.after(() => socket.terminate());
  await once(socket, "open");
  const send = data => socket.send(JSON.stringify(data));
  send({ t: "join", ...invite });
  await once(socket, "message");
  send({ t: "hello", key: invite.key });
  await wait(host, () => seatMask === 2);
  send({ t: "pad", seq: 2, mask: 128 });
  send({ t: "pad", seq: 1, mask: 1024 });
  send({ t: "pad", seq: 3, mask: 8192 });
  await wait(host, () => pads[1] === 128);
  await wait(host, () => pads[1] === 0 && seatMask === 2);
  socket.terminate();
  await wait(host, () => seatMask === 0);
});

test("a standalone file guest joins a local PeerJS room with no external assets", { timeout: 45000 }, async t => {
  const { root, url } = await fixture(t);
  const peerOptions = await signaling(t);
  const browser = await openBrowser(t);
  const host = await openPage(browser, url, peerOptions);
  const fragment = new URL(await hostRoom(host, "peer", 0)).hash;
  assert.match(fragment, /^#room=[0-9a-f]{32}&key=[0-9a-f]{32}&transport=peer$/);
  const html = pathJoin(root, "template.html"), entry = pathJoin(root, "guest.mjs");
  const css = [pathJoin(root, "base.css"), pathJoin(root, "theme.css"), pathJoin(root, "controls/touch.css")];
  const outFile = pathJoin(root, "private", "invite.html");
  const quote = "</ScRiPt><script>window.unexpected=true;</script><!--<script>";
  await writeFile(html, `<!doctype html><meta charset="utf-8"><!--GUEST_CSS-->
    <video></video><canvas></canvas><div id="touch"></div>
    <script>window.fragment="__ROOM_FRAGMENT__"</script><!--GUEST_JS-->`);
  await writeFile(css[0], 'body{color:red}body:before{content:"</STYLE>"}');
  await writeFile(css[1], 'body{color:rgb(40,50,60)}');
  await writeFile(entry, `
    import { joinRoom } from "./net/rooms.js";
    import { bindControls } from "./controls/index.mjs";
    window.quote = ${JSON.stringify(quote)};
    window.guest = await joinRoom({
      video: document.querySelector("video"), canvas: document.querySelector("canvas"),
      invite: window.fragment, peerOptions: ${JSON.stringify(peerOptions)}, iceServers: [],
      onRoute: route => { window.route = route; },
      onState: state => { window.roster = state.roster.length; },
    });
    bindControls({ onMask: guest.send, touchRoot: document.querySelector("#touch") });
  `);
  await buildGuest({ entry, html, css, outFile });
  const document = await readFile(outFile, "utf8");
  assert.equal(document.split("__ROOM_FRAGMENT__").length, 2);
  assert.ok(document.includes(await readFile(new URL("../node_modules/peerjs/LICENSE", import.meta.url), "utf8")));
  assert.doesNotMatch(document, /<!--GUEST_(JS|CSS)-->|sourceMappingURL=|turn\.peerjs\.com/);
  await writeFile(outFile, document.replace("__ROOM_FRAGMENT__", () => fragment));
  const page = await browser.newPage();
  const seen = [], errors = [];
  page.on("request", request => seen.push(request.url()));
  page.on("websocket", socket => seen.push(socket.url()));
  page.on("pageerror", error => errors.push(error.message));
  await page.route(/^https?:/, route => route.abort());
  const fileURL = pathToFileURL(outFile).href;
  await page.goto(fileURL);
  await page.waitForFunction(() => window.route === "direct" && window.roster === 25000, undefined,
    { timeout: 15000 }).catch(error => { throw Error(JSON.stringify(errors), { cause: error }); });
  assert.deepEqual(errors, []);
  assert.equal(await page.evaluate(() => window.quote), quote);
  assert.equal(await page.evaluate(() => window.unexpected), undefined);
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).color), "rgb(40, 50, 60)");
  assert.equal(await page.evaluate(() => document.querySelector("video").videoWidth), 320);
  assert.ok(seen.some(url => url.startsWith("ws://127.0.0.1:" + peerOptions.port + "/")));
  assert.ok(seen.every(url => url === fileURL || url.startsWith("ws://127.0.0.1:" + peerOptions.port + "/")));
  await page.keyboard.down("r");
  await wait(host, () => pads[1] === 128);
  await page.keyboard.up("r");
  await wait(host, () => pads[1] === 0);
  await page.locator('[data-mask="2048"]').hover();
  await page.mouse.down();
  await wait(host, () => pads[1] === 2048);
  await page.mouse.up();
  await wait(host, () => pads[1] === 0);
  await page.close();
  await wait(host, () => seatMask === 0);
});

test("file invite keeps private menus, gameplay and controls when the media connection fails", { timeout: 45000 }, async t => {
  const { url } = await fixture(t);
  const options = await signaling(t);
  const browser = await openBrowser(t);
  const host = await openPage(browser, url, options);
  const invite = await host.evaluate(async () => {
    const own = document.createElement("canvas");
    own.width = 320; own.height = 180;
    for (const [target, color] of [[own, "#e81312"], [canvas, "#105be7"]]) {
      const ctx = target.getContext("2d");
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 320, 180);
    }
    window.menu = true;
    window.room = await net.createRoom({
      ...options, transport: "peer", canvas, sourceForSeat: () => menu ? { canvas: own } : null,
      onPad: (seat, mask) => { pads[seat] = mask; },
      onSeats: (mask, players) => { window.players = players; },
    });
    return room.url;
  });
  const page = await openPage(browser, invite, options);
  await page.evaluate(() => {
    // PeerJS establishes the first connection. Only media is unavailable.
    const RTC = RTCPeerConnection;
    window.RTCPeerConnection = class extends RTC {
      async setRemoteDescription(desc) {
        if (desc.sdp.includes("m=video")) throw Error("No second media connection");
        return super.setRemoteDescription(desc);
      }
    };
  });
  assert.equal(await join(page), 1);
  await wait(page, () => routes.at(-1) === "relay" && !canvas.hidden &&
    canvas.getContext("2d").getImageData(4, 4, 1, 1).data[0] > 200);
  await page.keyboard.down("j");
  await wait(host, () => pads[1] === 256);
  await page.keyboard.up("j");
  await wait(host, () => pads[1] === 0);
  await host.evaluate(async () => { window.menu = false; await room.refreshSources(); });
  await wait(page, () => canvas.getContext("2d").getImageData(4, 4, 1, 1).data[2] > 200);
  await host.evaluate(async () => { window.menu = true; await room.refreshSources(); });
  await wait(page, () => canvas.getContext("2d").getImageData(4, 4, 1, 1).data[0] > 200);
  assert.deepEqual(await page.evaluate(() => routes), ["relay"]);
  await host.evaluate(() => room.close());
});

for (const transport of ["socket", "peer"]) test(transport + " recovers the same controller after an outage", { timeout: 45000 }, async t => {
  const { url } = await fixture(t);
  const peerOptions = transport === "peer" ? await signaling(t) : undefined;
  const browser = await openBrowser(t);
  const host = await openPage(browser, url, peerOptions);
  const invite = await hostRoom(host, transport, 12);
  const page = await openPage(browser, invite, peerOptions);
  await page.evaluate(async transport => {
    if (transport === "peer") {
      const RTC = RTCPeerConnection;
      window.RTCPeerConnection = class extends RTC {
        createDataChannel(...args) {
          const channel = super.createDataChannel(...args);
          window.activeSocket = channel;
          return channel;
        }
      };
    } else {
      const Socket = WebSocket;
      window.WebSocket = class extends Socket {
        constructor(...args) { super(...args); window.activeSocket = this; }
      };
    }
    window.tries = [];
    // Rejoining from memory also works with session storage disabled.
    Object.defineProperty(window, "sessionStorage", { get() { throw Error("Storage disabled"); } });
    window.guest = await net.joinRoom({
      video, canvas, reconnect: true, ...options,
      onReconnect: attempt => tries.push(attempt),
      onRoute: route => routes.push(route),
      onClose: reason => { window.closedReason = reason; },
    });
    guest.send(4);
  }, transport);
  await wait(host, () => pads[1] === 4);
  await wait(page, () => routes.at(-1) === "direct");
  await page.evaluate(() => activeSocket.close());
  await wait(page, () => tries.at(-1) === 0 && routes.length === 2);
  await wait(host, () => seatMask === 2 && pads[1] === 0);
  assert.equal(await page.evaluate(() => guest.seat), 1);
  await page.evaluate(() => guest.send(256));
  await wait(host, () => pads[1] === 256);
  await host.evaluate(() => room.close());
  await wait(page, () => Boolean(closedReason));
  assert.deepEqual(await page.evaluate(() => tries), [1, 0]);
});
