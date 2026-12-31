"""Stage the private room client beside the game's browser UI."""
from pathlib import Path
import shutil
import subprocess


def stage(output):
    here = Path(__file__).resolve().parent
    dependency = here / "node_modules" / "peerjs"
    if not (dependency / "dist" / "peerjs.min.js").is_file():
        raise SystemExit("Run npm ci --prefix browser/net before preparing the browser build.")
    target = Path(output) / "net"
    target.mkdir(parents=True, exist_ok=True)
    for name in ("rooms.js", "links.js", "wire.js"):
        shutil.copyfile(here / name, target / name)
    subprocess.run(["node", here / "vendor.mjs", target / "peerjs.min.js"], check=True)
    shutil.copyfile(dependency / "LICENSE", target / "peerjs-LICENSE.txt")
