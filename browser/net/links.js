// Message links carry admission, state and media negotiation. Socket links can
// also carry controls and JPEGs if WebRTC is unavailable on either end.
import { MAX_FRAME, MAX_SIGNAL, MAX_STATE, SEATS, SOCKET_PATH, isSocketID, parse } from "./wire.js";

export function randomID() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
}

export async function chooseTransport(baseURL) {
  if (baseURL.origin !== location.origin) return "peer";
  const response = await fetch(new URL("./", location.href), {
    method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(5000),
  });
  return response.headers.get("X-Rumble-Rooms") === "1" ? "socket" : "peer";
}

const defaultICE = [{ urls: "stun:stun.l.google.com:19302" }];

export function openLinks(options) {
  return options.transport === "socket" ? socketLinks(options) : peerLinks(options);
}

function socketLinks({ room, key, incoming, iceServers }) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + SOCKET_PATH);
    const guests = new Map();
    let ready = false, ice;
    const send = message => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (ws.bufferedAmount > 2 * MAX_FRAME) return ws.close(4000, "Network is congested.");
      ws.send(JSON.stringify(message));
    };
    const endpoint = {
      send,
      close: () => ws.close(),
      frame: (blob, recipients) => {
        if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > MAX_FRAME) return;
        if (recipients === undefined) {
          if (!ws.bufferedAmount) ws.send(blob);
          return;
        }
        // A late picture must never fall back to a broadcast or a reused seat.
        if (!recipients.length || recipients.length > SEATS.length ||
            !recipients.every(link => isSocketID(link.id) && guests.get(link.id) === link)) return;
        ws.send(new Blob([Uint8Array.of(recipients.length), ...recipients.map(link => link.id), blob]));
      },
    };
    const timeout = setTimeout(() => {
      reject(Error("Room server timed out."));
      ws.close();
    }, 10000);
    ws.onopen = () => send({ t: incoming ? "host" : "join", room, key });
    ws.onclose = event => {
      clearTimeout(timeout);
      const reason = event.reason || "Room server disconnected.";
      if (!ready) reject(Error(reason));
      else endpoint.onclose?.(reason);
      guests.clear();
    };
    ws.onmessage = ({ data }) => {
      if (typeof data !== "string") {
        if (!incoming && ready && data.size <= MAX_FRAME) endpoint.onframe?.(data);
        return;
      }
      const message = parse(data);
      if (!message) return;
      if (!ready && message.t === "ready") {
        clearTimeout(timeout);
        ready = true;
        ice = iceServers ?? message.iceServers ?? (location.hostname === "127.0.0.1" ? [] : defaultICE);
        endpoint.iceServers = ice;
        resolve(endpoint);
        return;
      }
      if (!ready) return;
      if (!incoming) return endpoint.onmessage?.(message);
      const id = message.id;
      if (message.t === "guest") {
        const link = {
          id,
          iceServers: iceServers ?? message.iceServers ?? ice,
          send: data => send({ t: "to", id, data }),
          close: () => { guests.delete(id); send({ t: "drop", id }); },
        };
        guests.set(id, link);
        incoming(link);
      } else if (message.t === "left") {
        guests.get(id)?.onclose?.("Guest left.");
        guests.delete(id);
      } else if (message.t === "from") {
        guests.get(id)?.onmessage?.(message.data);
      }
    };
  });
}

let peerLibrary;
function loadPeer() {
  if (typeof window.Peer === "function") return Promise.resolve(window.Peer);
  if (!peerLibrary) {
    peerLibrary = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = new URL("./peerjs.min.js", import.meta.url).href;
      script.onload = () => resolve(window.Peer);
      script.onerror = () => {
        peerLibrary = null;
        reject(Error("Could not load the room client. Rebuild the browser files."));
      };
      document.head.appendChild(script);
    });
  }
  return peerLibrary;
}

async function peerLinks({ room, incoming, iceServers = defaultICE, peerOptions = {}, onStatus }) {
  const Peer = await loadPeer();
  return new Promise((resolve, reject) => {
    const hostID = "rumble-" + room;
    // Supply our own ICE config. Never use PeerJS's bundled test TURN account.
    const peer = new Peer(incoming ? hostID : "guest-" + randomID(), {
      ...peerOptions, config: { iceServers },
    });
    let done = false, connected = false, retry;
    const timer = setTimeout(() => fail("Could not connect. Check the invite or try a hosted room."), 20000);
    const close = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(retry);
      peer.destroy();
    };
    // A peer invite already has an ordered data link, even if the separate
    // media connection fails. Send only requested fallback frames. Never
    // queue pictures behind a slow reader or forward them via signaling.
    const endpoint = {
      close,
      frame(blob, links) { for (const link of links) link.frame(blob); },
    };
    function fail(reason) {
      if (done) return;
      close();
      if (!connected) reject(Error(reason));
      else endpoint.onclose?.(reason);
    }
    function attach(connection) {
      // Binary serialization transparently chunks strings larger than 16 KiB.
      const link = incoming ? { close: () => connection.close() } : endpoint;
      link.iceServers = iceServers;
      link.send = message => {
        if (!connection.open) return;
        if (connection.dataChannel.bufferedAmount > 2 * MAX_FRAME) return connection.close();
        connection.send(JSON.stringify(message));
      };
      let outstanding = false;
      if (incoming) link.frame = blob => {
        if (!connection.open || outstanding || connection.bufferSize ||
            connection.dataChannel.bufferedAmount > 4096) return;
        outstanding = true;
        connection.send(blob);
      };
      connection.on("open", () => {
        if (incoming) return incoming(link);
        connected = true;
        clearTimeout(timer);
        resolve(link);
      });
      connection.on("data", text => {
        if (!incoming && text instanceof ArrayBuffer && text.byteLength <= MAX_FRAME) {
          link.onframe?.(new Blob([text], { type: "image/jpeg" }));
          link.send({ t: "frameRead" });
          return;
        }
        if (typeof text !== "string" || text.length > (incoming ? MAX_SIGNAL : MAX_STATE + 1024)) {
          return connection.close();
        }
        const message = parse(text);
        if (incoming && message?.t === "frameRead") outstanding = false;
        else if (message) link.onmessage?.(message);
      });
      connection.on("error", () => connection.close());
      connection.on("close", () => {
        if (incoming) link.onclose?.("Guest disconnected.");
        else fail("Host disconnected.");
      });
    }
    peer.on("call", call => call.close());
    peer.on("connection", connection => {
      if (!incoming || connection.serialization !== "binary") return connection.close();
      attach(connection);
    });
    peer.on("open", () => {
      if (done) return;
      if (connected) {
        if (incoming) onStatus?.("Private room ready.");
        return;
      }
      if (incoming) {
        connected = true;
        clearTimeout(timer);
        resolve(endpoint);
      } else {
        attach(peer.connect(hostID, { serialization: "binary", reliable: true }));
      }
    });
    peer.on("error", error => {
      if (!connected) fail(error.type === "peer-unavailable"
        ? "Host unavailable. Check the private invite." : "Cannot reach peer signaling.");
    });
    peer.on("disconnected", () => {
      if (!incoming || done || !connected) return;
      onStatus?.("Reconnecting to peer signaling…");
      clearTimeout(retry);
      retry = setTimeout(() => { if (!done && peer.disconnected) peer.reconnect(); }, 3000);
    });
    peer.on("close", () => fail("Peer room closed."));
  });
}
