// Keep the pinned upstream license. Exclude its public test TURN account even
// from dormant defaults in generated HTML. Runtime ICE comes from links.js.
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const dependency = new URL("./node_modules/peerjs/", import.meta.url);

export async function peerScript() {
  const original = await readFile(new URL("dist/peerjs.min.js", dependency), "utf8");
  const script = original.replace(/,\{urls:\["turn:[^}]+,credential:"[^"]+"\}/, "")
    .replace(/\/\/# sourceMappingURL=.*\s*$/, "");
  if (/\bturns?:|credential:"/.test(script)) throw Error("Review the bundled PeerJS ICE defaults.");
  return script;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await writeFile(process.argv[2], await peerScript());
}
