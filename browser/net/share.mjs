// An optional Quick Tunnel can reach a separate, single-document listener.
// Neither the launcher nor a room identifier is ever passed to cloudflared.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { constants, mkdtempSync, rmSync } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const name = process.platform === "win32" ? "cloudflared.exe" : "cloudflared";
const bundled = fileURLToPath(new URL("../../.player/tools/" + name, import.meta.url));
const token = () => randomBytes(16).toString("hex");
const hasBody = headers => headers["transfer-encoding"] !== undefined ||
  (headers["content-length"] !== undefined && headers["content-length"] !== "0");
const fragment = "__ROOM_FRAGMENT__";
const prefix = "/rooms/v1/share/";
// The tunnel banner is a standalone HTTPS origin. Ignore diagnostics such as
// an API endpoint or a URL with a path, port, or additional domain suffix.
const banner = /(?:^|[\s|])https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)\/?(?=[\s|])/i;
function guestHeaders(document) {
  // bundle.mjs emits inline scripts with escaped closing tags. Hash their
  // exact text after clearing the invite and normalizing HTML line endings.
  const scripts = document.replace(/\r\n?/g, "\n").matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi);
  const allow = Array.from(scripts, ([, text]) => "'sha256-" + createHash("sha256").update(text).digest("base64") + "'");
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": "default-src 'none'; script-src " + allow.join(" ") + "; style-src 'unsafe-inline'; " +
      "img-src data:; media-src blob:; connect-src wss://0.peerjs.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  };
}

async function executable(explicit) {
  const paths = (process.env.PATH || "").split(delimiter).filter(isAbsolute);
  const choices = explicit ? [explicit] : [
    ...new Set([...paths, "/opt/homebrew/bin", "/usr/local/bin"].map(dir => join(dir, name))), bundled,
  ];
  for (const file of choices) {
    if (!isAbsolute(file)) continue;
    try {
      await access(file, constants.X_OK);
      if ((await stat(file)).isFile()) return file;
    } catch { /* This installation is optional. */ }
  }
}

function listener(session, html, headers) {
  const server = createServer((req, res) => {
    if (!session.host || req.headers.host !== session.host || req.headersDistinct.host?.length !== 1 ||
        !["HEAD", "GET"].includes(req.method) || req.url !== "/" || hasBody(req.headers)) {
      return res.writeHead(404).end();
    }
    res.writeHead(200, { ...headers, "Content-Length": html.length, "X-Rumble-Guest": session.marker });
    res.end(req.method === "GET" ? html : undefined);
  });
  server.maxConnections = 32;
  server.on("upgrade", (_, socket) => socket.destroy());
  server.on("connect", (_, socket) => socket.destroy());
  return server;
}

// Discovery is local and passive. Only start() below creates a process or
// contacts a remote service, following a separate, explicit host action.
export async function createShare(root, {
  binary = process.env.CLOUDFLARED_PATH, launch = spawn, probe = fetch,
  leaseMs = 120000, tokenMs = 30000, startupMs = 35000,
} = {}) {
  const command = await executable(binary);
  if (!command) return null;
  const path = join(root, "guest-template.html");
  if (await realpath(path).catch(() => null) !== path) return null;
  const template = await readFile(path, "utf8").catch(() => "");
  if (template.split(fragment).length !== 2 || !template.includes('window.rumbleInvite = "__ROOM_FRAGMENT__"')) return null;
  const document = template.replace(fragment, "");
  const html = Buffer.from(document), headers = guestHeaders(document);
  let current;

  function expire(session, ms) {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => stop(session), ms);
    session.timer.unref();
  }
  function stop(session) {
    if (!session || current !== session) return;
    current = undefined;
    clearTimeout(session.timer);
    clearTimeout(session.retry);
    session.controller?.abort();
    session.server?.close();
    session.server?.closeAllConnections();
    if (session.pending && !session.pending.destroyed) session.pending.writeHead(503).end();
    session.kill?.();
  }
  async function verify(session) {
    if (session !== current) return;
    // The Quick Tunnel URL can be printed before it is reachable. Confirm the
    // public endpoint reaches this exact listener before offering a link.
    const controller = session.controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    let response;
    try {
      response = await probe("https://" + session.host + "/", {
        method: "HEAD", redirect: "error", signal: controller.signal,
      });
    } catch { /* DNS and tunnel registration may still be in progress. */ }
    finally { clearTimeout(timeout); }
    if (session !== current) return;
    if (response?.status !== 200 || response.headers.get("x-rumble-guest") !== session.marker) {
      session.retry = setTimeout(() => verify(session), 1250);
      return;
    }
    expire(session, leaseMs);
    session.pending.end(JSON.stringify({ origin: "https://" + session.host, leaseMs }));
    session.pending = null;
  }
  function start(session, res) {
    session.pending = res;
    session.marker = token();
    expire(session, startupMs);
    res.on("close", () => { if (!res.writableFinished) stop(session); });
    const server = session.server = listener(session, html, headers);
    server.on("error", () => stop(session));
    server.listen(0, "127.0.0.1", () => {
      if (session !== current) return server.close();
      const url = "http://127.0.0.1:" + server.address().port;
      let directory, child;
      const cleanup = () => {
        if (!directory) return;
        try { rmSync(directory, { force: true, recursive: true }); }
        catch { /* A locked child file must not interrupt the game. */ }
      };
      try {
        // Keep the host's personal tunnel configuration and credentials out.
        directory = mkdtempSync(join(tmpdir(), "rumble-share-"));
        child = launch(command, ["tunnel", "--no-autoupdate", "--protocol", "http2", "--url", url], {
          stdio: ["ignore", "pipe", "pipe"], windowsHide: true, cwd: directory,
          env: { HOME: directory, USERPROFILE: directory, PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
        });
      } catch {
        cleanup();
        return stop(session);
      }
      let force;
      const kill = () => { child.kill("SIGKILL"); cleanup(); };
      process.once("exit", kill);
      session.kill = () => {
        force = setTimeout(kill, 1500);
        force.unref();
        child.kill("SIGTERM");
      };
      const exited = () => {
        if (!session.kill) return;
        session.kill = null;
        clearTimeout(force);
        process.off("exit", kill);
        cleanup();
        stop(session);
      };
      child.once("error", exited);
      child.once("exit", exited);
      for (const output of [child.stdout, child.stderr]) {
        // A single address can straddle reads while the other pipe is busy.
        let tail = "";
        output.on("data", bytes => {
          if (current !== session || session.host) return;
          const text = tail + bytes;
          const found = text.match(banner);
          if (!found) { tail = text.slice(-128); return; }
          session.host = found[1].toLowerCase();
          tail = "";
          void verify(session);
        });
      }
    });
  }

  function handle(req, res) {
    const headers = req.headers;
    const secret = headers["x-rumble-share"];
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    const end = status => res.writeHead(status).end();
    if (req.method !== "POST" || req.socket.remoteAddress !== "127.0.0.1" ||
        headers.origin !== "http://" + headers.host || req.headersDistinct.host?.length !== 1 ||
        req.headersDistinct.origin?.length !== 1 || req.headersDistinct["x-rumble-share"]?.length !== 1 ||
        (headers["sec-fetch-site"] && headers["sec-fetch-site"] !== "same-origin") ||
        hasBody(headers) ||
        headers.forwarded || headers["x-forwarded-for"] || headers["cf-connecting-ip"]) return end(403);
    if (req.url === prefix + "token" && secret === "request") {
      if (current) return end(409);
      current = { token: token() };
      expire(current, tokenMs);
      return res.end(JSON.stringify({ token: current.token }));
    }
    if (!current || secret !== current.token) return end(403);
    if (req.url === prefix + "start") {
      if (current.server) return end(409);
      return start(current, res);
    }
    if (req.url === prefix + "renew") {
      if (!current.server || current.pending) return end(409);
      expire(current, leaseMs);
    } else if (req.url === prefix + "stop") stop(current);
    else return end(404);
    end(204);
  }
  return { handle, close: () => stop(current) };
}
