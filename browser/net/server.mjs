// Loopback only. For remote players, terminate HTTPS at a trusted reverse proxy.
import { createHmac, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { WebSocketServer, WebSocket } from "ws";
import { createShare } from "./share.mjs";
import { isKey, isSocketID, MAX_FRAME, MAX_SIGNAL, SEATS, SOCKET_ID_LENGTH, SOCKET_PATH, parse, validMenu } from "./wire.js";

const DEFAULT_ROOT = fileURLToPath(new URL("../../.player/browser/", import.meta.url));
const TYPES = new Map([
  [".html", "text/html; charset=utf-8"], [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"], [".mjs", "text/javascript; charset=utf-8"],
  [".wasm", "application/wasm"], [".json", "application/json"],
]);
const HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Rumble-Rooms": "1",
};
const GUEST_TYPES = new Set(["hello", "answer", "ice", "route", "pad", "menu", "ping", "leave"]);

async function serve(root, req, res) {
  const file = decodeURIComponent(req.url.split("?")[0]);
  if (file.split("/").some(segment => segment.startsWith(".")) || file.includes("\\")) throw Error();
  const path = await realpath(join(root, file === "/" ? "index.html" : file));
  const type = path === join(root, "net", "peerjs-LICENSE.txt") ? "text/plain" : TYPES.get(extname(path));
  if (!path.startsWith(root + sep) || !type) throw Error();
  const info = await stat(path);
  if (!info.isFile()) throw Error();
  res.writeHead(200, { ...HEADERS, "Content-Type": type, "Content-Length": info.size });
  if (req.method === "HEAD") return res.end();
  const stream = createReadStream(path);
  res.once("close", () => stream.destroy());
  stream.on("error", () => res.destroy()).pipe(res);
}

// coturn's shared-secret REST scheme. Never send the shared secret to clients.
function turnConfig(turnURLs, secret) {
  if (!turnURLs.length && !secret) return undefined;
  if (!secret || !turnURLs.length || !turnURLs.every(url => /^turns?:[^@\s]+$/.test(url))) {
    throw Error("Supply TURN_SECRET and comma-separated TURN_URLS (turn: or turns:).");
  }
  return () => {
    const username = Math.floor(Date.now() / 1000 + 3600) + ":" + randomBytes(12).toString("hex");
    const credential = createHmac("sha1", secret).update(username).digest("base64");
    return [{ urls: turnURLs, username, credential }];
  };
}

function transmit(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 2 * MAX_FRAME) return ws.close(1013, "Network is congested.");
  ws.send(JSON.stringify(payload));
}

function startBroker(sockets, iceServers) {
  const rooms = new Map();
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate();
      else { ws.alive = false; ws.ping(); }
    }
  }, 15000);
  heartbeat.unref();
  sockets.once("close", () => clearInterval(heartbeat));
  sockets.on("connection", ws => {
    let room, id, count = 0, bytes = 0, started = Date.now();
    ws.alive = true;
    ws.on("pong", () => { ws.alive = true; });
    ws.on("error", () => ws.terminate());
    const timer = setTimeout(() => ws.close(1008, "Room request timed out."), 8000);
    ws.on("close", () => {
      clearTimeout(timer);
      if (!room) return;
      if (room.host === ws) {
        rooms.delete(room.name);
        for (const guest of room.guests.values()) guest.close(1000, "Host ended the room.");
      } else {
        room.guests.delete(id);
        transmit(room.host, { t: "left", id });
      }
    });

    ws.on("message", (raw, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const invalid = () => ws.close(1008, "Invalid room message.");
      const isHost = room?.host === ws;
      const now = Date.now();
      if (now - started >= 1000) { count = 0; bytes = 0; started = now; }
      bytes += raw.length;
      if (++count > (isHost ? 800 : 240) || bytes > (isHost ? 8388608 : 131072)) return invalid();
      if (binary) {
        if (!isHost) return invalid();
        let recipients = room.guests.values();
        if (raw[0] >= 1 && raw[0] <= SEATS.length) {
          // Socket IDs are scoped to this room and change on every reconnect.
          recipients = new Set();
          let offset = 1;
          for (let i = 0; i < raw[0]; ++i) {
            const id = raw.toString("latin1", offset, offset + SOCKET_ID_LENGTH);
            if (!isSocketID(id)) return invalid();
            const guest = room.guests.get(id);
            if (guest) recipients.add(guest);
            offset += SOCKET_ID_LENGTH;
          }
          raw = raw.subarray(offset);
        }
        if (raw.length < 2 || raw.length > MAX_FRAME || raw[0] !== 0xff || raw[1] !== 0xd8) return invalid();
        for (const guest of recipients) {
          // Drop late pictures instead of queuing stale frames ahead of control messages.
          if (guest.relay && guest.readyState === WebSocket.OPEN && !guest.bufferedAmount) guest.send(raw);
        }
        return;
      }
      if (!isHost && raw.length > MAX_SIGNAL) return invalid();
      const message = parse(raw.toString("utf8"));
      if (!message) return invalid();
      if (!room) {
        if (!isKey(message.room) || !isKey(message.key)) return invalid();
        clearTimeout(timer);
        if (message.t === "host") {
          if (rooms.size >= 32 || rooms.has(message.room)) return ws.close(1013, "Cannot create room.");
          room = { name: message.room, key: message.key, host: ws, guests: new Map() };
          rooms.set(room.name, room);
          return transmit(ws, { t: "ready", iceServers: iceServers?.() });
        }
        if (message.t !== "join") return invalid();
        const target = rooms.get(message.room);
        if (!target || target.key !== message.key || target.host.readyState !== WebSocket.OPEN) {
          return ws.close(1008, "Invalid invite or room closed.");
        }
        // Host assigns seats. Keep room for a short-lived rejection or a reconnect.
        if (target.guests.size >= 6) return ws.close(1013, "Room full.");
        room = target;
        id = randomBytes(SOCKET_ID_LENGTH / 2).toString("hex");
        room.guests.set(id, ws);
        // The host tab may have been open longer than its initial TURN lease.
        transmit(room.host, { t: "guest", id, iceServers: iceServers?.() });
        return transmit(ws, { t: "ready", iceServers: iceServers?.() });
      }
      if (isHost) {
        const guest = room.guests.get(message.id);
        if (!guest) return;
        if (message.t === "drop") return guest.close(1000, "Host disconnected you.");
        if (message.t !== "to" || !message.data?.t) return invalid();
        if (message.data.t === "welcome") guest.relay = false;
        return transmit(guest, message.data);
      }
      if (!GUEST_TYPES.has(message.t)) return invalid();
      if (message.t === "menu" && (ws.relay === undefined || Object.keys(message).length !== 2 || !validMenu(message.event))) return;
      if (message.t === "route") {
        if (ws.relay === undefined || !["direct", "relay"].includes(message.route)) return invalid();
        ws.relay = message.route === "relay";
      }
      transmit(room.host, { t: "from", id, data: message });
    });
  });
}

export async function createRoomServer({
  root = DEFAULT_ROOT, publicOrigin, turnURLs = [], turnSecret, shareOptions, hd = false,
} = {}) {
  const canonicalRoot = await realpath(root);
  const publicURL = publicOrigin && new URL(publicOrigin);
  if (publicURL && (publicURL.protocol !== "https:" || publicURL.origin !== publicOrigin)) {
    throw Error("PUBLIC_ORIGIN must be an exact HTTPS origin without a trailing slash.");
  }
  const iceServers = turnConfig(turnURLs, turnSecret);
  if (hd && publicURL) throw Error("Mac acceleration is for local hosts only.");
  const mac = hd ? (await import("./accelerated.mjs")).acceleratedHost() : null;
  const share = publicURL ? null : await createShare(canonicalRoot, shareOptions);
  const expectedHost = () => publicURL?.host || "127.0.0.1:" + server.address().port;
  const server = createServer((req, res) => {
    const reject = () => { res.writeHead(404, HEADERS); res.end(); };
    if (req.headers.host !== expectedHost()) return reject();
    if (share && req.url.startsWith("/rooms/v1/share/")) return share.handle(req, res);
    if (!["GET", "HEAD"].includes(req.method)) return reject();
    if (mac && req.method === "HEAD" && req.url === "/") res.setHeader("X-Rumble-Mac", "1");
    if (share && req.method === "HEAD" && req.url === "/") res.setHeader("X-Rumble-Share", "1");
    serve(canonicalRoot, req, res).catch(reject);
  });
  const sockets = new WebSocketServer({
    noServer: true, perMessageDeflate: false, maxPayload: MAX_FRAME + 1 + SEATS.length * SOCKET_ID_LENGTH,
  });
  startBroker(sockets, iceServers);
  server.on("upgrade", (req, socket, head) => {
    if (mac && req.url.startsWith("/local-game/")) return mac.accept(req, socket, head, expectedHost());
    const origin = publicURL?.origin || "http://" + expectedHost();
    if (req.url !== SOCKET_PATH || req.headers.host !== expectedHost() ||
        req.headers.origin !== origin || sockets.clients.size >= 128) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, ws => sockets.emit("connection", ws));
  });
  // An upgraded WebSocket can keep the HTTP server's close event pending.
  // End local gameplay first so its private temporary directory is removed
  // even when the launcher quits before the tab does.
  let closing;
  const endSessions = () => {
    if (!closing) {
      for (const ws of sockets.clients) ws.terminate();
      sockets.close();
      closing = Promise.allSettled([share?.close(), mac?.close()]);
    }
    return closing;
  };
  server.on("close", endSessions);
  server.shutdown = () => {
    server.close();
    server.closeAllConnections();
    return endSessions();
  };
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: {
    port: { type: "string", default: "5187" }, hd: { type: "boolean" },
  } });
  const { PUBLIC_ORIGIN, TURN_URLS, TURN_SECRET } = process.env;
  const server = await createRoomServer({
    hd: values.hd,
    publicOrigin: PUBLIC_ORIGIN,
    turnURLs: TURN_URLS?.split(",").map(url => url.trim()),
    turnSecret: TURN_SECRET,
  });
  // The Python launcher sends SIGTERM when its window closes.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.once(signal, () => {
      server.shutdown();
      setTimeout(() => process.exit(0), 5000).unref();
    });
  }
  server.listen(Number(values.port), "127.0.0.1", () => {
    console.log("Browser rooms ready at " + (PUBLIC_ORIGIN || "http://127.0.0.1:" + server.address().port) + "/");
  });
}
