import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRoomServer } from "../server.mjs";

export async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), "room-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync("python3", ["-c", "from stage import stage; import sys; stage(sys.argv[1])", root],
    { cwd: fileURLToPath(new URL("../", import.meta.url)) });
  await mkdir(join(root, "controls"));
  for (const file of ["index.mjs", "touch.css"]) {
    await copyFile(new URL("../../controls/" + file, import.meta.url), join(root, "controls", file));
  }
  await writeFile(join(root, "index.html"),
    '<!doctype html><meta charset="utf-8"><canvas width=320 height=180></canvas><video></video><button>Sound</button>');
  const server = await createRoomServer({ root, ...options });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/";
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { url, server, root };
}

export async function openBrowser(t) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    channel: process.env.CHROME_PATH || existsSync(chromium.executablePath()) ? undefined : "chrome",
    args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"],
  });
  t.after(() => browser.close());
  return browser;
}
