// No browser, network, staged game, or real-time sleeps. Exercise the public
// room APIs against controllable WebSocket, RTC and media endpoints.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoom, joinRoom, readInvite } from "../rooms.js";

class Channel {
  readyState = "open";
  bufferedAmount = 0;
  sent = [];
  send(data) { this.sent.push(JSON.parse(data)); }
  receive(packet) { this.onmessage({ data: JSON.stringify(packet) }); }
  close() { this.readyState = "closed"; }
}

function clients(t, admission = { t: "welcome", seat: 1, resume: "c".repeat(32) }) {
  const sockets = [], peers = [], sessions = [], storage = new Map();
  const previous = new Map();
  let now = 0;
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  t.mock.method(performance, "now", () => now);
  function advance(ms) {
    now += ms;
    t.mock.timers.tick(ms);
  }
  function install(name, value) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  t.after(() => {
    for (const session of sessions) session.close();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  install("location", new URL("http://127.0.0.1/"));
  install("window", new EventTarget());
  install("sessionStorage", { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) });
  install("MediaStream", class {
    getTracks() { return [{ kind: "video", stop() {} }]; }
  });
  const canvas = () => ({
    width: 320, height: 180, captureStream: () => new MediaStream(),
    getContext: () => ({ drawImage() {} }), toBlob: callback => callback(new Blob(["frame"])),
  });
  install("document", Object.assign(new EventTarget(), { createElement: canvas }));
  install("createImageBitmap", async () => ({ width: 320, height: 180, close() {} }));
  install("WebSocket", class extends Channel {
    static OPEN = 1;
    readyState = 1;
    frames = 0;
    constructor() {
      super();
      sockets.push(this);
      queueMicrotask(() => this.onopen());
    }
    send(data) {
      if (data instanceof Blob) { this.frames++; return; }
      super.send(data);
      const { t } = this.sent.at(-1);
      if (t === "host" || t === "join") queueMicrotask(() => this.receive({ t: "ready", iceServers: [] }));
      if (t === "hello") queueMicrotask(() => this.receive(admission));
    }
    receive(packet) { return this.onmessage({ data: packet instanceof Blob ? packet : JSON.stringify(packet) }); }
  });
  install("RTCPeerConnection", class {
    connectionState = "connected";
    constructor() { peers.push(this); }
    addTrack() {}
    createDataChannel(label, options) {
      this.channel = Object.assign(new Channel(), { label, options });
      return this.channel;
    }
    async createOffer() { return { type: "offer", sdp: "test" }; }
    async setLocalDescription(value) { this.localDescription = value; }
    close() { this.connectionState = "closed"; }
  });

  async function host(options = {}) {
    const pads = [], seats = [];
    const room = await createRoom({
      transport: "socket", canvas: canvas(), blockedMask: 12,
      onPad: (seat, mask) => pads.push(mask), onSeats: mask => seats.push(mask),
      ...options,
    });
    sessions.push(room);
    const socket = sockets.at(-1);
    const invite = readInvite(room.url);
    const from = (id, data) => socket.receive({ t: "from", id, data });
    const reply = id => socket.sent.find(packet => packet.id === id && packet.t === "to")?.data;
    function add(id, extra) {
      socket.receive({ t: "guest", id });
      from(id, { t: "hello", key: invite.key, ...extra });
      const response = reply(id);
      if (response) return { ...response, channel: peers.at(-1)?.channel };
    }
    return { room, socket, invite, pads, seats, add, from, reply };
  }
  async function guest(invite) {
    const video = Object.assign(new EventTarget(), { videoWidth: 320, readyState: 2 });
    const routes = [];
    const session = await joinRoom({ invite, video, canvas: canvas(), onRoute: route => routes.push(route) });
    sessions.push(session);
    const socket = sockets.at(-1);
    return { ...session, socket, pc: peers.at(-1), routes, video };
  }
  return { host, guest, advance, install };
}

test("the Mac preference offers H.264 first and preserves other video codecs", async t => {
  const runtime = clients(t);
  const codecs = ["video/VP8", "video/rtx", "video/H264", "video/VP9", "video/H264"]
    .map((mimeType, i) => ({ mimeType, id: i }));
  runtime.install("RTCRtpSender", { getCapabilities: type => type === "video" && { codecs } });
  const sender = {};
  const preferences = [];
  t.mock.method(RTCPeerConnection.prototype, "addTrack", () => sender);
  RTCPeerConnection.prototype.getTransceivers = () => [{
    sender, setCodecPreferences(list) { preferences.push(list.map(c => c.id)); },
  }];
  const mac = await runtime.host({ preferH264: true });
  assert.equal(mac.add("mac").seat, 1);
  assert.deepEqual(preferences, [[2, 4, 0, 1, 3]]);
  assert.deepEqual(codecs.map(c => c.id), [0, 1, 2, 3, 4]);
  const web = await runtime.host();
  assert.equal(web.add("web").seat, 1);
  assert.equal(preferences.length, 1);
});

test("unsupported codec preferences leave the offer and guest controls usable", async t => {
  const runtime = clients(t);
  runtime.install("RTCRtpSender", { getCapabilities: () => ({ codecs: [{ mimeType: "video/H264" }] }) });
  const sender = {};
  t.mock.method(RTCPeerConnection.prototype, "addTrack", () => sender);
  RTCPeerConnection.prototype.getTransceivers = () => [{
    sender, setCodecPreferences() { throw new Error("Unsupported"); },
  }];
  const mac = await runtime.host({ preferH264: true });
  const p2 = mac.add("p2");
  p2.channel.receive({ t: "pad", seq: 1, mask: 128 });
  assert.deepEqual(mac.pads, [128]);
});

test("ordered pad preserves a fast tap when direct delivery overtakes signaling", async t => {
  const runtime = clients(t);
  const host = await runtime.host();
  const { channel } = host.add("p2");
  assert.deepEqual(channel.options, { ordered: true }); // no retransmit or expiry limit
  const guest = await runtime.guest(host.invite);
  guest.send(128);
  const delayed = guest.socket.sent.find(packet => packet.t === "pad");
  const direct = new Channel();
  guest.pc.ondatachannel({ channel: direct });
  guest.send(0);
  for (const packet of direct.sent) channel.receive(packet);
  host.from("p2", delayed);
  assert.deepEqual(host.pads, [128, 0]);

  guest.send(2048);
  direct.bufferedAmount = 4096;
  guest.send(0);
  for (const packet of guest.socket.sent.filter(packet => packet.t === "pad")) host.from("p2", packet);
  for (const packet of direct.sent) channel.receive(packet);
  assert.deepEqual(host.pads, [128, 0, 2048, 0]);
});

test("an active seat cannot be displaced, a stalled seat can be resumed, and silence expires it", async t => {
  const runtime = clients(t);
  const host = await runtime.host();
  const first = host.add("first");
  const saved = { preferred: 1, resume: first.resume };
  first.channel.receive({ t: "pad", seq: 1, mask: 256 });
  runtime.advance(800);
  assert.deepEqual(host.pads, [256, 0]);
  assert.equal(host.add("different-token", { preferred: 1, resume: "b".repeat(32) }).t, "reject");
  runtime.advance(1300);
  assert.equal(host.add("different", { preferred: 1 }).t, "reject");
  const next = host.add("returning", saved);
  assert.equal(next.seat, 1);
  assert.notEqual(next.resume, first.resume);
  assert.deepEqual(host.seats, [2, 2]); // no false departure during a handoff
  first.channel.receive({ t: "pad", seq: 2, mask: 512 });
  assert.equal(host.pads.at(-1), 0);
  runtime.advance(13000);
  assert.equal(host.add("old-token", saved).t, "reject");
  host.from("returning", { t: "ping", time: 1 });
  runtime.advance(3000);
  assert.equal(host.seats.at(-1), 2);
  runtime.advance(12100);
  assert.equal(host.seats.at(-1), 0);
  assert.equal(host.add("new-player").seat, 1);
});

test("a fast reload waits for its original seat while another friend can still join", async t => {
  const runtime = clients(t);
  const host = await runtime.host({ blockedMask: 0 });
  const old = host.add("old");
  const saved = { preferred: 1, resume: old.resume };
  runtime.advance(800);
  assert.equal(host.add("reload", saved), undefined);
  host.from("reload", { t: "hello", key: host.invite.key });
  host.from("reload", { t: "pad", seq: 1, mask: 8 });
  assert.equal(host.add("friend").seat, 2);
  runtime.advance(1199);
  assert.equal(host.reply("reload"), undefined);
  assert.deepEqual(host.pads, []);
  runtime.advance(1);
  assert.equal(host.reply("reload").seat, 1);
  assert.notEqual(host.reply("reload").resume, old.resume);
  assert.deepEqual(host.seats, [2, 6, 6]);
  old.channel.receive({ t: "pad", seq: 2, mask: 4 });
  host.from("reload", { t: "pad", seq: 1, mask: 2 });
  assert.deepEqual(host.pads, [0, 2]);
  assert.equal(host.add("stale", saved).t, "reject");
});

test("a live owner keeps the seat and the duplicate never occupies a spare", async t => {
  const runtime = clients(t, { t: "reject", reason: "occupied" });
  const host = await runtime.host({ blockedMask: 0 });
  const { seat, resume } = host.add("owner");
  assert.equal(host.add("duplicate", { preferred: seat, resume }), undefined);
  runtime.advance(1800);
  host.from("owner", { t: "ping", time: 1 });
  runtime.advance(200);
  assert.deepEqual(host.reply("duplicate"), { t: "reject", reason: "occupied" });
  assert.deepEqual(host.seats, [2]);
  await assert.rejects(runtime.guest(host.invite), /seat.*in use/i);
  assert.equal(host.add("friend").seat, 2);
});

test("a delayed handoff rechecks the owner and the host's current blocked seats", async t => {
  const runtime = clients(t, { t: "reject", reason: "blocked" });
  const host = await runtime.host({ blockedMask: 0 });
  for (const id of ["a", "b", "c"]) {
    const { seat, resume } = host.add(id);
    assert.equal(host.add("retry-" + id, { preferred: seat, resume }), undefined);
  }
  host.from("a", { t: "leave" });
  assert.equal(host.add("replacement").seat, 1);
  host.room.setBlocked(4);
  host.from("c", { t: "leave" });
  runtime.advance(2000);
  assert.deepEqual(host.reply("retry-a"), { t: "reject", reason: "occupied" });
  assert.deepEqual(host.reply("retry-b"), { t: "reject", reason: "blocked" });
  assert.equal(host.reply("retry-c").seat, 3);
  await assert.rejects(runtime.guest(host.invite), /seat.*closed.*round/i);
  host.from("replacement", { t: "pad", seq: 1, mask: 8 });
  assert.equal(host.pads.at(-1), 8);
});

test("two simultaneous retries can only use the same resume token once", async t => {
  const runtime = clients(t);
  const host = await runtime.host({ blockedMask: 0 });
  const { seat, resume } = host.add("owner", { preferred: 3 });
  const attempts = ["one", "two"];
  for (const id of attempts) host.add(id, { preferred: seat, resume });
  runtime.advance(2000);
  const replies = attempts.map(host.reply);
  assert.deepEqual(replies.map(r => r.t).sort(), ["reject", "welcome"]);
  assert.equal(replies.find(r => r.t === "welcome").seat, 3);
  assert.deepEqual(host.seats, [8, 8]);
});

test("closing a pending connection or room cancels its handoff", async t => {
  const runtime = clients(t);
  const host = await runtime.host({ blockedMask: 0 });
  const { seat, resume } = host.add("owner");
  const saved = { preferred: seat, resume };
  host.add("gone", saved);
  host.socket.receive({ t: "left", id: "gone" });
  runtime.advance(2000);
  assert.equal(host.reply("gone"), undefined);
  host.from("owner", { t: "ping", time: 1 });
  host.add("pending", saved);
  host.room.close();
  runtime.advance(8000);
  assert.equal(host.reply("pending"), undefined);
  assert.deepEqual(host.seats, [2, 0]);
});

test("guest stores the rotating seat token for this room in the same tab", async t => {
  const runtime = clients(t);
  const host = await runtime.host();
  const first = await runtime.guest(host.invite);
  first.close();
  const next = await runtime.guest(host.invite);
  const hello = next.socket.sent.find(packet => packet.t === "hello");
  assert.equal(hello.preferred, 1);
  assert.equal(hello.resume, "c".repeat(32));
  assert.equal(host.invite.resume, undefined);
});

test("socket video starts with zero relayed frames and stops relay when direct video arrives", async t => {
  const runtime = clients(t);
  const host = await runtime.host();
  host.add("p2");
  const guest = await runtime.guest(host.invite);
  const requests = () => guest.socket.sent.filter(packet => packet.t === "route");
  runtime.advance(2999);
  assert.equal(host.socket.frames, 0);
  assert.deepEqual(requests(), []);
  runtime.advance(1);
  assert.deepEqual(requests(), [{ t: "route", route: "relay" }]);
  assert.equal(host.socket.frames, 0);
  host.from("p2", requests().at(-1));
  runtime.advance(100);
  assert.ok(host.socket.frames > 0);
  await guest.socket.receive(new Blob(["jpeg"]));
  assert.deepEqual(guest.routes, ["relay"]);
  guest.video.dispatchEvent(new Event("playing"));
  assert.deepEqual(guest.routes, ["relay", "direct"]);
  host.from("p2", requests().at(-1));
  const frames = host.socket.frames;
  runtime.advance(5000);
  assert.equal(host.socket.frames, frames);
  await guest.socket.receive(new Blob(["late"]));
  assert.deepEqual(guest.routes, ["relay", "direct"]);
});

test("explicit failure requests fallback immediately, once", async t => {
  const runtime = clients(t);
  const host = await runtime.host();
  const guest = await runtime.guest(host.invite);
  guest.socket.receive({ t: "noMedia" });
  guest.socket.receive({ t: "noMedia" });
  runtime.advance(3100);
  const routes = guest.socket.sent.filter(packet => packet.t === "route");
  assert.deepEqual(routes, [{ t: "route", route: "relay" }]);
});

test("menu input is ordered, validated on both ends and bound to its admitted link", async t => {
  const runtime = clients(t);
  const events = [];
  const host = await runtime.host({ onMenu: (seat, event) => events.push([seat, event]) });
  const { channel } = host.add("p2");
  const guest = await runtime.guest(host.invite);
  const direct = new Channel();
  guest.pc.ondatachannel({ channel: direct });
  const accepted = [
    { kind: "layout", tall: true }, { kind: "layout", tall: false },
    { kind: "hover", x: 639, y: 0 }, { kind: "page", x: 0, y: 479, dir: -1 },
    { kind: "page", x: 3, y: 4, dir: 1 }, { kind: "tap", x: 200, y: 320 },
    { kind: "search", value: "a".repeat(24) }, { kind: "search", value: "" },
    { kind: "searchKey", key: "Enter" }, { kind: "searchKey", key: "ArrowUp" },
    { kind: "searchKey", key: "ArrowDown" },
  ];
  const rejected = [
    { kind: "layout" }, { kind: "layout", tall: 1 }, { kind: "layout", tall: true, seat: 3 },
    null, 1, [], {}, { kind: "drag", x: 10, y: 20 }, { kind: "hover", x: -1, y: 0 },
    { kind: "page", x: 0, y: 0, dir: 0 }, { kind: "tap", x: 640, y: 200 },
    { kind: "tap", x: 0, y: 480 }, { kind: "tap", x: 0.5, y: 0 }, { kind: "tap", x: "3", y: 1 },
    { kind: "tap", x: 3, y: 1, seat: 3 }, { kind: "search", value: "a".repeat(25) },
    { kind: "search", value: 1 }, { kind: "search", value: "", extra: 0 },
    { kind: "searchKey", key: "Space" }, { kind: "searchKey", key: 256 },
    { kind: "searchKey" }, { kind: "searchKey", key: "Enter", seat: 3 },
  ];
  for (const event of rejected) {
    assert.equal(guest.menu(event), false);
    channel.receive({ t: "menu", event });
    host.from("p2", { t: "menu", event });
  }
  host.from("p2", { t: "menu", event: accepted[0], seat: 3 });
  assert.deepEqual(events, []);
  for (const event of accepted) assert.equal(guest.menu(event), true);
  const sent = guest.socket.sent.filter(message => message.t === "menu");
  assert.equal(sent.length, accepted.length);
  for (const message of sent) host.from("p2", message);
  assert.deepEqual(events, accepted.map(event => [1, event]));
  host.from("p2", { t: "leave" });
  channel.receive({ t: "menu", event: accepted[0] });
  assert.equal(events.length, accepted.length);
  guest.close();
  assert.equal(guest.menu(accepted[0]), false);
});

test("Enter cannot overtake a guest's final search text on the faster pad channel", async t => {
  const runtime = clients(t);
  const input = { blur() {} };
  document.getElementById = id => id === "findToy" ? input : {};
  const { bindMenu } = await import("../../menu/inputs.mjs");
  const { MenuView } = await import("../../menu/view.mjs");
  const { Lobby } = await import("../../menu/lobby.mjs");
  const fighters = [25, 6, 9, 133, 448, 3, 52, 445, 392, 39, 94, 395, 150].map(species =>
    ({ species, name: "Toy " + species, types: [], moves: [], first: 1, second: 2 }));
  const room = new Lobby({ collection: { fighters, moves: [] } });
  room.setGuests(2);
  const seat = room.seats[1];
  seat.openPicker();
  seat.filter("1");
  assert.equal(seat.filtered[0].species, 133);
  const host = await runtime.host({
    onPad: (_, mask) => seat.pad(mask),
    onMenu: (_, event) => MenuView.prototype.event.call({ room, seat }, event),
  });
  const { channel } = host.add("p2");
  const guest = await runtime.guest(host.invite);
  const direct = new Channel();
  guest.pc.ondatachannel({ channel: direct });
  bindMenu(guest.menu);
  input.value = "150";
  input.oninput();
  input.onkeydown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
  for (const packet of direct.sent) channel.receive(packet);
  assert.equal(seat.screen, "picker");
  for (const packet of guest.socket.sent.filter(p => p.t === "menu")) host.from("p2", packet);
  assert.equal(seat.screen, "team");
  assert.equal(seat.toy.fighter.species, 150);
  assert.equal(seat.held, 0);
  // A delayed confirmation from a closed picker must not reopen it.
  host.from("p2", { t: "menu", event: { kind: "searchKey", key: "Enter" } });
  assert.equal(seat.screen, "team");
});

test("late JPEG callbacks cannot cross a menu switch, reused seat or room close", async t => {
  const runtime = clients(t);
  const pending = [];
  t.mock.method(document, "createElement", () => ({
    getContext: () => ({ drawImage() {} }),
    toBlob: callback => pending.push(callback),
  }));
  const privateView = { canvas: { width: 640, height: 480 } };
  let source = privateView;
  const host = await runtime.host({ sourceForSeat: () => source });
  function admit(id) {
    assert.equal(host.add(id).seat, 1);
    host.from(id, { t: "route", route: "relay" });
  }
  function capture() {
    runtime.advance(80);
    assert.equal(pending.length, 1);
    const finish = pending.shift();
    return () => finish(new Blob(["jpeg"]));
  }
  const id = "a".repeat(24);
  admit(id);
  const oldMenu = capture();
  source = null;
  await host.room.refreshSources();
  oldMenu();
  const oldGame = capture();
  source = privateView;
  await host.room.refreshSources();
  oldGame();
  const departing = capture();
  host.from(id, { t: "leave" });
  admit("b".repeat(24));
  departing();
  assert.equal(host.socket.frames, 0);
  capture()();
  assert.equal(host.socket.frames, 1);
  const last = capture();
  host.room.close();
  last();
  assert.equal(host.socket.frames, 1);
});

test("a dropped game client stops moving but keeps its seat and rotates its ticket on rejoin", async t => {
  const runtime = clients(t);
  const host = await runtime.host();
  const { seat, resume, channel } = host.add("p2", { reconnect: true });
  channel.receive({ t: "pad", seq: 1, mask: 1028 });
  host.socket.receive({ t: "left", id: "p2" });
  assert.deepEqual(host.pads, [1028, 0]);
  assert.equal(host.seats.at(-1), 2);
  host.room.broadcast({ phase: 4 });
  await host.room.refreshSources();
  assert.equal(host.add("third").t, "reject");
  assert.equal(host.add("wrong", { preferred: seat, resume: "b".repeat(32) }).reason, "occupied");
  runtime.advance(500);
  const back = host.add("back", { preferred: seat, resume, reconnect: true });
  assert.equal(back.seat, seat);
  assert.notEqual(back.resume, resume);
  channel.receive({ t: "pad", seq: 2, mask: 8 });
  assert.equal(host.pads.at(-1), 0);
  back.channel.receive({ t: "pad", seq: 1, mask: 256 });
  assert.equal(host.pads.at(-1), 256);
  host.socket.receive({ t: "left", id: "back" });
  assert.equal(host.add("stale", { preferred: seat, resume }).reason, "occupied");
  runtime.advance(14900);
  assert.equal(host.seats.at(-1), 2);
  runtime.advance(200);
  assert.equal(host.seats.at(-1), 0);
  assert.equal(host.add("fresh").seat, seat);
});

test("closing a room cancels all reconnect holds and explicit leaves free their seat", async t => {
  const runtime = clients(t);
  const host = await runtime.host();
  host.add("p2", { reconnect: true });
  host.from("p2", { t: "leave" });
  assert.equal(host.seats.at(-1), 0);
  host.add("p3", { reconnect: true });
  host.socket.receive({ t: "left", id: "p3" });
  assert.equal(host.seats.at(-1), 2);
  host.room.close();
  assert.equal(host.seats.at(-1), 0);
});
