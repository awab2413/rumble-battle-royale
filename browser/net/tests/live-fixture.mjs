// The live test serves the existing browser build unchanged. Only the test
// browser's networking is redirected. The two clients use fresh profiles.
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { WebSocket, WebSocketServer } from "ws";
import { createRoomServer } from "../server.mjs";

// Replace only the public signaling address and ICE servers. PeerJS, the
// browser's actual RTC connections and both production clients run as shipped.
function loopback(signal) {
  const Socket = window.WebSocket;
  window.WebSocket = class extends Socket {
    constructor(address, protocols) {
      const url = new URL(address, location.href);
      if (url.hostname !== "0.peerjs.com") throw Error("Unexpected socket endpoint.");
      super(signal + "?id=" + encodeURIComponent(url.searchParams.get("id")), protocols);
    }
  };
  const RTC = window.RTCPeerConnection;
  const local = config => ({ ...config, iceServers: [] });
  window.RTCPeerConnection = class extends RTC {
    constructor(config) { super(local(config)); }
    setConfiguration(config) { return super.setConfiguration(local(config)); }
  };
}

export async function liveRoom(t, executablePath) {
  const host = "127.0.0.1";
  const hd = process.env.RUMBLE_HD === "1";
  const server = await createRoomServer({ hd });
  let broker, browser, directory;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      for (const client of broker?.clients || []) client.terminate();
      broker?.close();
      await server.shutdown();
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  });
  server.listen(0, host);
  await once(server, "listening");
  const origin = "http://" + host + ":" + server.address().port;
  directory = await mkdtemp(join(tmpdir(), "rumble-live-"));
  const file = join(directory, "invite.html");
  const invite = pathToFileURL(file).href;
  const peers = new Map();
  let unexpected = false, offers = 0, answers = 0;
  broker = new WebSocketServer({ host, port: 0 });
  await once(broker, "listening");
  const signal = "ws://" + host + ":" + broker.address().port + "/";
  broker.on("connection", (ws, req) => {
    const id = new URL(req.url, signal).searchParams.get("id");
    if (!/^(rumble|guest)-[a-f0-9]{32}$/.test(id) || peers.has(id)) return ws.close();
    peers.set(id, ws);
    ws.on("error", () => { unexpected = true; });
    ws.on("close", () => peers.delete(id));
    ws.on("message", bytes => {
      const message = JSON.parse(bytes);
      if (message.type === "HEARTBEAT") return;
      const target = peers.get(message.dst);
      if (target?.readyState !== WebSocket.OPEN) return;
      if (message.type === "OFFER") offers++;
      if (message.type === "ANSWER") answers++;
      target.send(JSON.stringify({ ...message, src: id }));
    });
    ws.send(JSON.stringify({ type: "OPEN" }));
  });

  browser = await chromium.launch({
    executablePath, headless: true,
    args: [
      "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows", "--disable-gpu-watchdog",
      "--disable-features=WebRtcHideLocalIpsWithMdns",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
    ],
  });

  async function open(guest) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 840 }, hasTouch: guest, acceptDownloads: !guest, serviceWorkers: "block",
    });
    await context.addInitScript(loopback, signal);
    await context.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (["GET", "HEAD"].includes(request.method()) && (guest ? url.href === invite : url.origin === origin)) {
        return route.continue();
      }
      unexpected = true;
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("websocket", socket => {
      if (hd && !guest && socket.url() === origin.replace("http:", "ws:") + "/local-game/teams") return;
      if (!socket.url().startsWith(signal)) unexpected = true;
    });
    page.on("pageerror", () => { unexpected = true; });
    page.on("crash", () => { unexpected = true; });
    await page.goto(guest ? invite : origin);
    return page;
  }

  return {
    host: () => open(false),
    async guest(download) {
      await download.saveAs(file);
      const html = await readFile(file, "utf8");
      const template = await readFile(new URL("../../../.player/browser/guest-template.html", import.meta.url), "utf8");
      const fragment = html.match(/#room=[a-f0-9]{32}&key=[a-f0-9]{32}&transport=peer/)?.[0];
      // Compare as a boolean. A failed string assertion could print the invite.
      if (!fragment || template.replace("__ROOM_FRAGMENT__", fragment) !== html) throw Error("Invalid guest file.");
      return open(true);
    },
    isolated: () => !unexpected && peers.size === 2 && offers > 0 && answers > 0,
  };
}
