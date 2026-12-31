// Build a generic guest document. Only the host tab inserts a private invite.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { peerScript } from "./vendor.mjs";

// On Macs with optimized storage, resolving a package through an evicted
// manifest can block even when npm's executable is already on disk.
if (process.platform === "darwin" && !process.env.ESBUILD_BINARY_PATH) {
  const binary = new URL(`./node_modules/@esbuild/darwin-${process.arch}/bin/esbuild`, import.meta.url);
  if (existsSync(binary)) process.env.ESBUILD_BINARY_PATH = fileURLToPath(binary);
}
const { build, transform } = await import("esbuild");

const JS_MARK = "<!--GUEST_JS-->";
const CSS_MARK = "<!--GUEST_CSS-->";
const FRAGMENT = "__ROOM_FRAGMENT__";
const peer = new URL("./node_modules/peerjs/", import.meta.url);
const common = {
  target: "es2022", minify: true, charset: "ascii", legalComments: "inline",
  supported: { "inline-script": true, "inline-style": true },
};

// A portable invite may only import the guest UI, networking and input.
// Resolve this small graph directly so esbuild never scans the host project
// or parent folders for package metadata and unrelated configuration.
const guestFiles = new Set(["interface.mjs", "net/rooms.js", "net/wire.js", "net/links.js",
  "controls/index.mjs", "menu/inputs.mjs"]);
function guestModules(entry) {
  return {
    name: "guest-files",
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => {
        if (args.kind === "entry-point") return { path: "guest.mjs", namespace: "invite" };
        const name = posix.join(posix.dirname(args.importer), args.path);
        if (!guestFiles.has(name)) throw Error("Unexpected guest import: " + args.path);
        return { path: name, namespace: "invite" };
      });
      builder.onLoad({ filter: /.*/, namespace: "invite" }, async ({ path }) => ({
        contents: await readFile(path === "guest.mjs" ? entry : join(dirname(entry), path)),
        loader: "js",
      }));
    },
  };
}

function script(source, type = "") {
  // esbuild escapes closing tags. Guard that invariant and avoid the HTML
  // parser's legacy script-comment state for strings containing <!--.
  if (/<\/script/i.test(source)) throw Error("Unexpected closing script tag in guest code.");
  return "<script" + type + ">\n" + source.replaceAll("<!--", "\\x3c!--") + "\n</script>";
}

export async function buildGuest({ entry, html, css, outFile }) {
  if (!isAbsolute(outFile)) throw Error("The guest output path must be absolute.");
  const [template, styles, peerSource, license, guest] = await Promise.all([
    readFile(html, "utf8"),
    Promise.all(css.map(path => readFile(path, "utf8"))),
    peerScript(),
    readFile(new URL("LICENSE", peer), "utf8"),
    build({
      ...common, entryPoints: [entry], platform: "browser", format: "esm",
      bundle: true, write: false, metafile: true, plugins: [guestModules(entry)], logLevel: "silent",
    }),
  ]);
  for (const mark of [JS_MARK, CSS_MARK, FRAGMENT]) {
    if (template.split(mark).length !== 2) throw Error("Guest template needs exactly one " + mark);
  }
  if (guest.outputFiles.length !== 1 || Object.values(guest.metafile.outputs).some(out => out.imports.length)) {
    throw Error("Guest code must bundle into one self-contained module.");
  }
  const [style, library] = await Promise.all([
    transform(styles.join("\n"), { ...common, loader: "css" }),
    transform(peerSource, { ...common, loader: "js" }),
  ]);
  if (/<\/style/i.test(style.code) || /@import\b/i.test(style.code)) throw Error("Expected inline guest styles.");
  const scripts = script("/*!\n" + license.replaceAll("*/", "* /") + "\n*/\n" + library.code) +
    "\n" + script(guest.outputFiles[0].text, ' type="module"');
  const document = template
    .replace(CSS_MARK, () => "<style>\n" + style.code + "</style>")
    .replace(JS_MARK, () => scripts);
  if (document.split(FRAGMENT).length !== 2) throw Error("Ambiguous guest invite placeholder.");
  await mkdir(dirname(outFile), { recursive: true });
  await writeFile(outFile, document);
}
