import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { guestLink } from "../../share.mjs";
import { readInvite } from "../rooms.js";

const room = "a".repeat(32), key = "b".repeat(32), token = "c".repeat(32);
const fragment = "#room=" + room + "&key=" + key + "&transport=peer";
const local = "http://127.0.0.1:1234/private?local=true" + fragment;
const origin = "https://guest-exercise.trycloudflare.com";
const ok = () => new Response(null, { status: 204 });

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function client(t, overrides = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = [];
  let lost = 0;
  const handlers = {
    token: () => Response.json({ token }),
    start: () => Response.json({ origin, leaseMs: 120000 }),
    renew: ok, stop: ok, ...overrides,
  };
  const host = guestLink({
    fetch(url, options) {
      const action = url.split("/").at(-1);
      requests.push({ url, options, action });
      return handlers[action]();
    },
    onLost() { lost++; },
  });
  t.after(host.close);
  return {
    ...host, requests, handlers,
    actions: () => requests.map(r => r.action),
    lost: () => lost,
    async tick(ms) { t.mock.timers.tick(ms); await setImmediate(); },
  };
}

test("only the peer fragment is copied onto the public origin, and closing cancels renewal", async t => {
  const c = client(t);
  assert.deepEqual(c.requests, []);
  const result = await c.create(local);
  assert.equal(result, origin + "/" + fragment);
  assert.deepEqual(readInvite(result), { room, key, transport: "peer" });
  await c.tick(29999);
  assert.deepEqual(c.actions(), ["token", "start"]);
  await c.tick(1);
  await c.tick(30000);
  c.close();
  c.close();
  await c.tick(120000);
  assert.equal(c.lost(), 0);
  assert.deepEqual(c.actions(), ["token", "start", "renew", "renew", "stop"]);
  for (const { url, options, action } of c.requests) {
    assert.equal(url, "/rooms/v1/share/" + action);
    assert.equal(options.body, undefined);
    assert.equal(options.method, "POST");
    assert.equal(options.mode, "same-origin");
    assert.equal(options.redirect, "error");
    assert.equal(options.keepalive, action === "stop");
    assert.deepEqual(options.headers, { "X-Rumble-Share": action === "token" ? "request" : token });
    assert.ok(!JSON.stringify(options).includes(key) && !JSON.stringify(options).includes(room));
  }
});

test("invalid invites and malformed control responses cannot publish a link", async t => {
  const c = client(t);
  for (const bad of [local.replace("peer", "socket"), local + "&x=1", local.replace(key, "short")]) {
    await assert.rejects(c.create(bad));
  }
  assert.deepEqual(c.actions(), []);
  c.handlers.token = () => Response.json({ token: "bad" });
  await assert.rejects(c.create(local));
  assert.deepEqual(c.actions(), ["token"]);
  c.handlers.token = () => Response.json({ token });
  for (const response of [
    { origin: "http://guest.trycloudflare.com" }, { origin: origin + "/different" },
    { origin: origin + ".example" }, { origin: "https://-bad.trycloudflare.com" },
    { origin: [origin] }, { origin, leaseMs: -1 },
  ]) {
    c.handlers.start = () => Response.json(response);
    await assert.rejects(c.create(local));
    assert.equal(c.actions().at(-1), "stop");
  }
});

test("an immediate restart waits for a late token to be released", async t => {
  const pending = deferred();
  const c = client(t, { token: () => pending.promise });
  const first = c.create(local);
  await assert.rejects(c.create(local));
  c.close();
  c.handlers.token = () => Response.json({ token: "d".repeat(32) });
  const second = c.create(local);
  assert.deepEqual(c.actions(), ["token"]);
  pending.resolve(Response.json({ token }));
  assert.equal(await first, undefined);
  assert.equal(await second, origin + "/" + fragment);
  assert.deepEqual(c.actions(), ["token", "stop", "token", "start"]);
  assert.equal(c.requests[1].options.headers["X-Rumble-Share"], token);
});

test("canceling startup cannot replace a newer link or report it lost", async t => {
  const pending = deferred();
  const c = client(t, { start: () => pending.promise });
  const first = c.create(local);
  await c.tick(0);
  c.close();
  c.handlers.start = () => Response.json({ origin });
  assert.equal(await c.create(local), origin + "/" + fragment);
  pending.reject(Error("Canceled"));
  assert.equal(await first, undefined);
  await c.tick(30000);
  assert.equal(c.lost(), 0);
  assert.deepEqual(c.actions(), ["token", "start", "stop", "token", "start", "renew"]);
});

test("temporary renewal failures can recover, an expired token ends the link once", async t => {
  const c = client(t, { start: () => Response.json({ origin, leaseMs: 4000 }) });
  await c.create(local);
  c.handlers.renew = () => { throw Error("Disconnected"); };
  await c.tick(1000);
  c.handlers.renew = () => new Response(null, { status: 503 });
  await c.tick(1000);
  c.handlers.renew = ok;
  await c.tick(1000);
  await c.tick(1000);
  assert.equal(c.lost(), 0);
  c.handlers.renew = () => new Response(null, { status: 403 });
  await c.tick(1000);
  await c.tick(30000);
  assert.equal(c.lost(), 1);
  assert.deepEqual(c.actions().slice(-2), ["renew", "stop"]);
});

test("a stalled renewal cannot keep an expired link alive or revive it later", async t => {
  const pending = deferred();
  const c = client(t, { renew: () => pending.promise });
  await c.create(local);
  await c.tick(30000);
  await c.tick(89999);
  assert.equal(c.lost(), 0);
  await c.tick(1);
  assert.equal(c.lost(), 1);
  pending.resolve(ok());
  await c.tick(0);
  await c.tick(120000);
  assert.deepEqual(c.actions(), ["token", "start", "renew", "stop"]);
});
