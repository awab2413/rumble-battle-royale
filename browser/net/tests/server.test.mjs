import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { fixture } from "./fixture.mjs";
import { createRoomServer } from "../server.mjs";
import { readInvite } from "../rooms.js";
import { SOCKET_PATH } from "../wire.js";

const invitation = { room: "1".repeat(32), key: "2".repeat(32), transport: "socket" };

function newSocket(t, url, origin = new URL(url).origin) {
  const socket = new WebSocket(url.replace("http:", "ws:") + SOCKET_PATH.slice(1), { origin });
  t.after(() => socket.terminate());
  return socket;
}

async function register(t, url, kind) {
  const socket = newSocket(t, url);
  await once(socket, "open");
  socket.send(JSON.stringify({ ...invitation, t: kind }));
  const [frame] = await once(socket, "message");
  const ready = JSON.parse(frame.toString());
  assert.equal(ready.t, "ready");
  return { socket, ready };
}

test("only a complete valid URL fragment is an invite", () => {
  const href = "https://site.invalid/play";
  const args = new URLSearchParams(invitation);
  assert.deepEqual(readInvite(href + "#" + args), invitation);
  assert.equal(readInvite(href + "?" + args), null);
  args.set("transport", "unrecognized");
  assert.equal(readInvite(href + "#" + args), null);
  args.set("transport", "peer");
  args.delete("key");
  assert.equal(readInvite(href + "#" + args), null);
});

test("isolated static preview excludes private files, directory listings and symlink escapes", async t => {
  const { root, url } = await fixture(t);
  await writeFile(join(root, "entry.mjs"), "void 0;");
  await writeFile(join(root, "excluded.bin"), "private");
  await symlink(new URL("../server.mjs", import.meta.url), join(root, "escape.mjs"));
  const page = await fetch(url);
  assert.equal(page.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.equal(page.headers.get("cross-origin-embedder-policy"), "require-corp");
  assert.equal(page.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal((await fetch(url, { method: "HEAD" })).headers.get("x-rumble-rooms"), "1");
  assert.match((await fetch(url + "entry.mjs")).headers.get("content-type"), /javascript/);
  assert.doesNotMatch(await (await fetch(url + "net/peerjs.min.js")).text(), /turn\.peerjs\.com|sourceMappingURL=/);
  for (const name of ["net/", "excluded.bin", "escape.mjs"]) {
    assert.equal((await fetch(url + name)).status, 404);
  }
  assert.equal((await fetch(url, { method: "POST", body: "hello" })).status, 404);
});

test("room requires an origin match and the entire invite", async t => {
  const { url } = await fixture(t);
  const denied = newSocket(t, url, "https://unrelated.invalid");
  await once(denied, "error");
  const { socket: host } = await register(t, url, "host");
  const wrong = newSocket(t, url);
  await once(wrong, "open");
  wrong.send(JSON.stringify({ ...invitation, t: "join", key: "0".repeat(32) }));
  assert.equal((await once(wrong, "close"))[0], 1008);
  const incoming = once(host, "message");
  const { socket: guest } = await register(t, url, "join");
  assert.equal(JSON.parse((await incoming)[0]).t, "guest");
  const ended = once(guest, "close");
  host.close();
  assert.equal((await ended)[0], 1000);
});

test("broker forwards JPEGs only to guests who requested fallback", { timeout: 5000 }, async t => {
  // This is a socket-only test. No stage, game or browser is required.
  const server = await createRoomServer({ root: fileURLToPath(new URL("./", import.meta.url)) });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const { socket: host } = await register(t, url, "host");
  const guests = [];
  for (const seat of [1, 2]) {
    const incoming = once(host, "message");
    const { socket } = await register(t, url, "join");
    const { id } = JSON.parse((await incoming)[0]);
    const welcome = once(socket, "message");
    host.send(JSON.stringify({ t: "to", id, data: { t: "welcome", seat } }));
    await welcome;
    guests.push({ id, socket });
  }
  async function route(guest, route) {
    const acknowledgement = once(host, "message");
    guest.socket.send(JSON.stringify({ t: "route", route }));
    assert.equal(JSON.parse((await acknowledgement)[0]).id, guest.id);
  }
  function frameCounts(targets) {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    // Count binary frames preceding a marker on the same ordered socket.
    const counts = guests.map(({ socket }) => new Promise(resolve => {
      let count = 0;
      function receive(raw, binary) {
        if (binary) { assert.deepEqual(raw, jpeg); count++; return; }
        socket.off("message", receive);
        resolve(count);
      }
      socket.on("message", receive);
    }));
    host.send(targets ? Buffer.concat([Buffer.from([targets.length]), Buffer.from(targets.join("")), jpeg]) : jpeg);
    for (const { id } of guests) host.send(JSON.stringify({ t: "to", id, data: { t: "state" } }));
    return Promise.all(counts);
  }
  assert.deepEqual(await frameCounts(), [0, 0]);
  await route(guests[0], "relay");
  assert.deepEqual(await frameCounts(), [1, 0]);
  assert.deepEqual(await frameCounts([guests[1].id]), [0, 0]);
  await route(guests[1], "relay");
  assert.deepEqual(await frameCounts([guests[0].id]), [1, 0]);
  assert.deepEqual(await frameCounts([guests[1].id]), [0, 1]);
  assert.deepEqual(await frameCounts(guests.map(guest => guest.id)), [1, 1]);
  assert.deepEqual(await frameCounts(["f".repeat(24)]), [0, 0]); // stale socket
  await route(guests[0], "direct");
  assert.deepEqual(await frameCounts(), [0, 1]);
});

test("passwords for TURN are temporary and unique per socket", async t => {
  const turnSecret = "test-only-secret";
  const turnURLs = ["turns:turn.invalid:5349?transport=tcp"];
  const { root, url } = await fixture(t, { turnSecret, turnURLs });
  await assert.rejects(createRoomServer({ root, turnURLs }), /TURN_SECRET/);
  await assert.rejects(createRoomServer({ root, publicOrigin: "http://site.invalid" }), /HTTPS/);
  const { socket, ready: host } = await register(t, url, "host");
  const incoming = once(socket, "message");
  const { ready: guest } = await register(t, url, "join");
  const refreshed = JSON.parse((await incoming)[0]);
  assert.notEqual(refreshed.iceServers[0].credential, host.iceServers[0].credential);
  assert.deepEqual(host.iceServers[0].urls, turnURLs);
  assert.notEqual(host.iceServers[0].credential, guest.iceServers[0].credential);
  assert.ok(!JSON.stringify(host).includes(turnSecret));
  const ttl = Number(guest.iceServers[0].username.split(":")[0]) - Date.now() / 1000;
  assert.ok(ttl > 3500 && ttl <= 3600);
});
