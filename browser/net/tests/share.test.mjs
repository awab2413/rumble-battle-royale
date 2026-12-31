// All tunnel processes and public probes are replaced. Actual HTTP requests in
// these tests only connect to an ephemeral IPv4 loopback port.
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocket } from "ws";
import { buildGuest } from "../bundle.mjs";
import { createRoomServer } from "../server.mjs";
import { peerScript } from "../vendor.mjs";
import { openBrowser } from "./fixture.mjs";

const publicHost = "guest-exercise.trycloudflare.com";
const template = '<!doctype html><script>window.rumbleInvite = "__ROOM_FRAGMENT__"</script>';
const path = "/rooms/v1/share/";
const source = fileURLToPath(new URL("../../", import.meta.url));

test("the standalone invite cannot pull in host modules", async t => {
  const root = await mkdtemp(join(tmpdir(), "invite-import-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entry = join(root, "guest.mjs");
  await writeFile(join(root, "player.js"), "window.host = true");
  await writeFile(entry, 'import "./player.js"');
  await assert.rejects(buildGuest({
    entry, html: join(source, "index.html"), css: [join(source, "style.css")],
    outFile: join(root, "invite.html"),
  }), /Unexpected guest import/);
});

function send(url, method = "GET", headers = {}, body) {
  assert.equal(new URL(url).hostname, "127.0.0.1");
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers, agent: false }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function fake(t, { unavailable, hosted, escaped, silent, wrongMarker, frontend } = {}) {
  const root = await mkdtemp(join(tmpdir(), "share-test-"));
  const file = join(root, "guest-template.html");
  if (frontend) {
    const html = join(source, "index.html");
    await writeFile(join(root, "index.html"), await readFile(html));
    await buildGuest({
      html, entry: join(source, "guest.mjs"), outFile: file,
      css: ["style.css", "controls/touch.css"].map(name => join(source, name)),
    });
  } else {
    await writeFile(join(root, "index.html"), "private launcher" + template);
    if (escaped) await symlink(join(root, "index.html"), file);
    else await writeFile(file, template);
  }
  const children = [], probes = [], events = new EventEmitter();
  const shareOptions = {
    // The real executable is never invoked. Even with a developer's local
    // installation the fixture cannot start cloudflared or call its service.
    binary: unavailable ? join(root, "missing") : process.execPath,
    launch(command, args, options) {
      const child = Object.assign(new EventEmitter(), {
        command, args, options, target: args.at(-1), killed: [],
        stderr: new PassThrough(), stdout: new PassThrough(),
        kill(signal) { this.killed.push(signal); this.emit("exit", null, signal); },
      });
      children.push(child);
      queueMicrotask(() => {
        events.emit("launched");
        child.stdout.write("https://api.trycloudflare.com/tunnel\nhttps://extra.trycloudflare.com");
        child.stdout.write(".example.test\n");
        if (!silent) {
          child.stderr.write(" | https://guest-exercise.try");
          child.stdout.write("Tunnel is starting\n");
          child.stderr.write("cloudflare.com   |\n");
        }
      });
      return child;
    },
    async probe(url, { method, redirect }) {
      probes.push({ url, method, redirect });
      const reply = await send(children.at(-1).target, method, { host: publicHost });
      if (wrongMarker) reply.headers["x-rumble-guest"] = "wrong";
      events.emit("probed");
      return new Response(null, { status: reply.status, headers: reply.headers });
    },
  };
  const publicOrigin = hosted ? "https://local-test.invalid" : undefined;
  const server = await createRoomServer({ root, publicOrigin, shareOptions });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const host = new URL(publicOrigin || base).host;
  t.after(async () => {
    if (server.listening) server.close();
    server.closeAllConnections();
    await rm(root, { recursive: true, force: true });
  });
  const post = (action, secret = "request", extra = {}, body) => send(base + path + action, "POST", {
    host, origin: publicOrigin || base, "x-rumble-share": secret, ...extra,
  }, body);
  return {
    server, base, children, probes, events, post, file,
    async advertised() { return (await send(base, "HEAD", { host })).headers["x-rumble-share"]; },
    async token() { return JSON.parse((await post("token")).text).token; },
  };
}

test("public origins, absent binaries and symlinked templates do not offer a link", async t => {
  for (const option of [{ hosted: true }, { unavailable: true }, { escaped: true }]) {
    const f = await fake(t, option);
    assert.equal(await f.advertised(), undefined);
    assert.equal((await f.post("token")).status, 404);
    assert.equal(f.children.length, 0);
  }
});

test("discovery and credentials are passive and controls require same-origin, empty POSTs", async t => {
  const f = await fake(t);
  assert.equal(await f.advertised(), "1");
  assert.equal((await send(f.base + path + "token")).status, 403);
  assert.equal((await f.post("token", "request", { host: "localhost" })).status, 404);
  for (const extra of [
    { origin: "https://elsewhere.invalid" }, { origin: "null" }, { "sec-fetch-site": "cross-site" },
    { "x-forwarded-for": "127.0.0.1" }, { "x-rumble-share": "" },
  ]) assert.equal((await f.post("token", "request", extra)).status, 403);
  assert.equal((await f.post("token", "request", {}, "private")).status, 403);
  const token = await f.token();
  assert.match(token, /^[a-f0-9]{32}$/);
  assert.equal((await f.post("token")).status, 409);
  assert.equal((await f.post("start", "wrong")).status, 403);
  assert.equal((await f.post("start", token, { origin: "null" })).status, 403);
  assert.equal((await f.post("renew", token)).status, 409);
  assert.equal((await f.post("stop", token)).status, 204);
  assert.equal((await f.post("start", token)).status, 403);
  assert.equal(f.children.length, 0);
  assert.equal(f.probes.length, 0);
});

test("only the guest document is served on a second listener with the expected hostname", async t => {
  const f = await fake(t);
  const token = await f.token();
  const started = await f.post("start", token);
  assert.equal(started.status, 200);
  assert.deepEqual(JSON.parse(started.text), { origin: "https://" + publicHost, leaseMs: 120000 });
  assert.deepEqual(f.probes, [{ url: "https://" + publicHost + "/", method: "HEAD", redirect: "error" }]);
  const [child] = f.children;
  assert.notEqual(child.target, f.base);
  assert.equal(child.command, process.execPath);
  assert.deepEqual(child.args, ["tunnel", "--no-autoupdate", "--protocol", "http2", "--url", child.target]);
  assert.equal(child.options.env.TUNNEL_TOKEN, undefined);
  const get = (resource, method) => send(child.target + resource, method, { host: publicHost });
  const result = await get("/");
  assert.equal(result.status, 200);
  assert.equal(result.text, template.replace("__ROOM_FRAGMENT__", ""));
  assert.equal(result.headers["x-rumble-rooms"], undefined);
  assert.match(result.headers["cache-control"], /no-store/);
  assert.match(result.headers["content-security-policy"], /script-src 'sha256-[A-Za-z0-9+/]{43}=';/);
  assert.doesNotMatch(result.headers["content-security-policy"], /script-src[^;]*'unsafe-inline'/);
  assert.equal((await get("/", "HEAD")).text, "");
  assert.equal((await send(child.target)).status, 404);
  assert.equal((await get("/", "POST")).status, 404);
  for (const resource of ["/index.html", "/guest-template.html", "/net/rooms.js", "/rooms/v1", path + "token", "/?key=x"]) {
    assert.equal((await get(resource)).status, 404);
  }
  const ws = new WebSocket(child.target.replace("http:", "ws:") + "/rooms/v1", { headers: { host: publicHost } });
  await once(ws, "error");
  assert.equal((await f.post("start", token)).status, 409);
  assert.equal((await f.post("stop", "wrong")).status, 403);
  assert.equal((await f.post("renew", token)).status, 204);
  assert.equal((await f.post("stop", token)).status, 204);
  await assert.rejects(get("/"));
  assert.deepEqual(child.killed, ["SIGTERM"]);
  assert.equal((await f.post("renew", token)).status, 403);
});

test("token and lease expiry, renewal, and closing the launcher clean up the child", async t => {
  const f = await fake(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = await f.token();
  t.mock.timers.tick(30001);
  assert.equal((await f.post("start", first)).status, 403);
  const token = await f.token();
  await f.post("start", token);
  t.mock.timers.tick(110000);
  await f.post("renew", token);
  t.mock.timers.tick(110000);
  assert.deepEqual(f.children[0].killed, []);
  t.mock.timers.tick(10001);
  assert.deepEqual(f.children[0].killed, ["SIGTERM"]);
  await f.post("start", await f.token());
  f.server.close();
  await once(f.server, "close");
  assert.deepEqual(f.children[1].killed, ["SIGTERM"]);
});

test("a pending start is cancellable, and a mismatched origin marker times out", async t => {
  const f = await fake(t, { wrongMarker: true });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const token = await f.token();
  const first = f.post("start", token);
  await once(f.events, "probed");
  assert.equal((await f.post("stop", token)).status, 204);
  assert.equal((await first).status, 503);
  const second = f.post("start", await f.token());
  await once(f.events, "probed");
  t.mock.timers.tick(35001);
  assert.equal((await second).status, 503);
  assert.equal(f.children.every(child => child.killed.length === 1), true);
});

test("a failed subprocess releases the port and permits a new request", async t => {
  const f = await fake(t, { silent: true });
  const first = await f.token();
  const pending = f.post("start", first);
  await once(f.events, "launched");
  f.children[0].emit("error", Error("private diagnostic"));
  const response = await pending;
  assert.equal(response.status, 503);
  assert.equal(response.text, "");
  assert.equal(f.probes.length, 0);
  await assert.rejects(send(f.children[0].target));
  assert.notEqual(await f.token(), first);
});

test("closing the host tab before startup finishes stops the pending tunnel", { timeout: 5000 }, async t => {
  const f = await fake(t, { silent: true });
  const token = await f.token();
  const req = request(f.base + path + "start", {
    method: "POST", headers: { origin: f.base, "x-rumble-share": token },
  });
  req.on("error", () => {});
  req.end();
  await once(f.events, "launched");
  const exited = once(f.children[0], "exit");
  req.destroy();
  await exited;
  assert.equal((await f.post("renew", token)).status, 403);
  assert.equal(f.probes.length, 0);
});

test("host buttons create, copy and close a link whose guests can also join by file", { timeout: 50000 }, async t => {
  const f = await fake(t, { frontend: true });
  const browser = await openBrowser(t);
  const folder = await mkdtemp(join(tmpdir(), "share-client-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, "guest.html"), fileURL = pathToFileURL(file).href;
  const origin = "https://" + publicHost;
  const modules = new Set(["/hosting.mjs", "/share.mjs", "/interface.mjs", "/controls/index.mjs",
    "/net/rooms.js", "/net/links.js", "/net/wire.js"]);
  const peers = new Map(), errors = [], controls = [];

  async function open(role, href) {
    const context = await browser.newContext({ serviceWorkers: "block" });
    // The real PeerJS client only talks to an in-memory signaling broker.
    await context.routeWebSocket("**/*", ws => {
      const url = new URL(ws.url());
      if (url.hostname !== "0.peerjs.com" || (role === "link" && url.protocol !== "wss:")) {
        errors.push("unexpected socket");
        return ws.close();
      }
      const id = url.searchParams.get("id");
      peers.set(id, ws);
      ws.onClose(() => peers.delete(id));
      ws.onMessage(data => {
        const msg = JSON.parse(data);
        if (msg.type !== "HEARTBEAT") peers.get(msg.dst)?.send(JSON.stringify({ ...msg, src: id }));
      });
      ws.send(JSON.stringify({ type: "OPEN" }));
    });
    await context.addInitScript(() => {
      const RTC = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends RTC {
        constructor(config) { super({ ...config, iceServers: [] }); }
        setConfiguration(config) { return super.setConfiguration({ ...config, iceServers: [] }); }
      };
      Object.defineProperty(navigator, "clipboard", { value: {
        writeText: async text => { window.copied = text; },
      } });
      window.violations = [];
      document.addEventListener("securitypolicyviolation", e => window.violations.push(e.violatedDirective));
    });
    await context.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if (role === "host" && url.origin === f.base) {
        if (modules.has(url.pathname)) {
          return route.fulfill({ contentType: "text/javascript", path: join(source, url.pathname) });
        }
        if (url.pathname === "/net/peerjs.min.js") {
          return route.fulfill({ contentType: "text/javascript", body: await peerScript() });
        }
        if (url.pathname.startsWith(path)) {
          controls.push(url.pathname.slice(path.length));
          if (req.postData() || url.search || url.hash || req.method() !== "POST") errors.push("nonempty control");
        }
        return route.continue();
      }
      if (role === "link" && url.origin === origin && url.pathname === "/" && !url.search) {
        // Exercise the exact public response and CSP, without public traffic.
        const reply = await send(f.children.at(-1).target, "GET", { host: publicHost });
        return route.fulfill({ status: reply.status, headers: reply.headers, body: reply.text });
      }
      if (role === "file" && url.href === fileURL) return route.continue();
      errors.push("unexpected resource");
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    if (role === "host") await page.clock.install();
    page.on("pageerror", error => errors.push(error.name));
    await page.goto(href).catch(() => { throw Error("Could not load the " + role + " page."); });
    return page;
  }
  const host = await open("host", f.base);
  await host.evaluate(async () => {
    const { hosting } = await import("./hosting.mjs");
    document.querySelector("#lobby").hidden = true;
    document.querySelector("main").hidden = false;
    const canvas = document.querySelector("#screen");
    const ctx = canvas.getContext("2d");
    setInterval(() => {
      ctx.fillStyle = "orange";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }, 50);
    const room = hosting({ canvas, control() {}, pad() {} });
    room.update({ menus: ["team", "team", "team", "team"], mask: 0 });
  });
  await host.locator("#room").click();
  await host.locator("#openOnline").click();
  const share = host.locator("#shareLink");
  await share.waitFor();
  const [download] = await Promise.all([host.waitForEvent("download"), host.locator("#copy").click()]);
  await download.saveAs(file);
  assert.deepEqual(controls, []); // Saving the portable file cannot publish a page.
  await share.click();
  await host.locator("#link").waitFor();
  assert.equal(await host.evaluate(() => window.copied), undefined);
  await share.click();
  const copied = await host.evaluate(() => window.copied);
  const link = new URL(copied);
  assert.ok(link.origin === origin && link.pathname === "/" && !link.search && !link.username && !link.password);
  assert.ok(/^#room=[0-9a-f]{32}&key=[0-9a-f]{32}&transport=peer$/.test(link.hash));
  assert.ok(await readFile(file, "utf8") === (await readFile(f.file, "utf8")).replace("__ROOM_FRAGMENT__", link.hash));
  const renewed = host.waitForResponse(response => response.url() === f.base + path + "renew");
  await host.clock.fastForward(30000);
  assert.equal((await renewed).status(), 204);
  // Losing the temporary page must leave the room and file option intact.
  f.children[0].emit("exit", 1, null);
  const expired = host.waitForResponse(response => response.url() === f.base + path + "renew");
  await host.clock.fastForward(31000);
  assert.equal((await expired).status(), 403);
  await host.locator("#link").waitFor({ state: "hidden" });
  assert.equal(await host.locator("#link").inputValue(), "");
  assert.ok(await host.locator("#copy").isVisible());
  await share.click();
  await host.locator("#link").waitFor();
  const replacement = await host.locator("#link").inputValue();
  assert.ok(new URL(replacement).hash === link.hash);
  const bare = await open("link", origin + "/");
  assert.equal(await bare.locator("#file").count(), 0);
  assert.ok(await bare.locator("#choose").isHidden());
  assert.ok(await bare.locator("#error").textContent());
  assert.equal(peers.size, 1);
  await bare.close();
  for (const [role, url, seat] of [["link", replacement, "P2"], ["file", fileURL, "P3"]]) {
    const guest = await open(role, url);
    assert.equal(await guest.locator("#file").count(), 0);
    await guest.locator("#choose").click();
    await guest.waitForFunction(() => {
      const video = document.getElementById("watch");
      return !video.hidden && video.videoWidth && video.getVideoPlaybackQuality().totalVideoFrames > 1;
    });
    assert.equal(await guest.locator("#seat").textContent(), seat);
    assert.deepEqual(await guest.evaluate(() => window.violations), []);
  }
  const stopped = once(f.children.at(-1), "exit");
  await host.locator("#end").click();
  await stopped;
  assert.deepEqual(controls, ["token", "start", "renew", "renew", "stop", "token", "start", "stop"]);
  assert.deepEqual(f.children.at(-1).killed, ["SIGTERM"]);
  assert.deepEqual(errors, []);
});
