"""Launch Rumble's browser host. The game file is selected inside Chrome."""
import argparse
from http.client import HTTPConnection
import json
import os
import platform
from pathlib import Path
import shutil
import subprocess
import sys
import time
import webbrowser
import zipfile

from prepare import prepare

NETWORK = Path(__file__).resolve().parent / "net"


def node_runtime():
    # Finder's environment does not always include the player's nvm setup.
    # Pick a working installation and use that same Node for the build,
    # the npm shebang, esbuild and the room server.
    nvm = Path(os.environ.get("NVM_DIR", Path.home() / ".nvm")) / "versions" / "node"
    paths = os.get_exec_path()
    if sys.platform == "darwin":
        paths = [str(p) for p in sorted(nvm.glob("v*/bin"), reverse=True)] + paths
        paths += ["/opt/homebrew/opt/node@22/bin", "/usr/local/bin", "/opt/homebrew/bin"]
    for folder in dict.fromkeys(paths):
        if not folder or not os.path.isabs(folder):
            continue
        node = shutil.which("node", path=folder)
        if not node:
            continue
        try:
            major = subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"],
                                            stderr=subprocess.DEVNULL, timeout=5)
        except (OSError, subprocess.SubprocessError):
            continue
        if major.strip().isdigit() and int(major) >= 20:
            os.environ["PATH"] = folder + os.pathsep + os.environ.get("PATH", "")
            return node
    raise SystemExit("Install Node.js 20 or newer with npm, then open the launcher again.")


def dependencies():
    node = node_runtime()
    package = json.loads((NETWORK / "package.json").read_text())
    versions = {**package["dependencies"], "esbuild": package["devDependencies"]["esbuild"]}

    def installed(name, version):
        manifest = NETWORK / "node_modules" / name / "package.json"
        return manifest.is_file() and json.loads(manifest.read_text())["version"] == version

    if not all(installed(name, version) for name, version in versions.items()):
        npm = shutil.which("npm")
        if not npm:
            raise SystemExit("Install npm with Node.js to prepare the browser host.")
        print("Installing the browser's network and build tools…", flush=True)
        subprocess.run([npm, "ci", "--include=dev", "--no-audit", "--no-fund", "--ignore-scripts"],
                       cwd=NETWORK, check=True)
    return node


def running(port, hd=False, *, optional=False):
    connection = HTTPConnection("127.0.0.1", port, timeout=1)
    try:
        connection.request("HEAD", "/")
        response = connection.getresponse()
        if response.status == 200 and response.getheader("X-Rumble-Rooms") == "1":
            if hd != (response.getheader("X-Rumble-Mac") == "1"):
                if optional:
                    return False
                raise SystemExit("Another Rumble host is running here. Use a different port.")
            return True
        if optional:
            return False
        raise SystemExit(f"Another server is using port {port}. Try --port {port + 1}.")
    except ConnectionRefusedError:
        return False
    except OSError:
        if optional:
            return False
        raise
    finally:
        connection.close()


def show(port, auto_open):
    url = f"http://127.0.0.1:{port}/"
    print(f"Open {url} in Chrome and choose your US game file.", flush=True)
    if not auto_open:
        return
    if sys.platform == "darwin":
        if subprocess.run(["open", "-a", "Google Chrome", url]).returncode == 0:
            return
    webbrowser.open(url)


def build_hd(node):
    from mac.build import build
    from prepare import pad_writes, script_writes
    build(node, pad_writes(), script_writes())


def select_host(args):
    """Return (port, use Mac core, Node executable or None for reuse). Never restart a game."""
    apple = sys.platform == "darwin" and platform.machine() == "arm64"
    hd = args.hd or (args.auto and apple)
    port = args.port if args.port is not None else (5188 if hd else 5186)
    if not args.build_only:
        if running(port, hd):
            return port, hd, None
        if args.auto and hd and args.port is None and running(5186, optional=True):
            return 5186, False, None
    node = dependencies()
    prepare(args.runtime)
    if hd:
        try:
            build_hd(node)
        except (OSError, ValueError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
            if not args.auto:
                raise
            # Never load a failed/unverified Mac build. The separate browser
            # runtime was verified by prepare() and keeps the WAD in Chrome.
            print(f"Mac acceleration unavailable ({error}). Using Chrome instead.", flush=True)
            hd = False
            port = args.port or 5186
            if not args.build_only and running(port, hd):
                return port, hd, None
    return port, hd, node


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int)
    host = parser.add_mutually_exclusive_group()
    host.add_argument("--auto", action="store_true", help="Prefer Mac acceleration on Apple silicon")
    host.add_argument("--hd", action="store_true", help="Require the local Apple silicon Wii core and video encoder")
    parser.add_argument("--runtime", type=Path, help="Use a pinned local wasm-dolphin checkout")
    parser.add_argument("--no-open", action="store_true", help="Do not open Chrome")
    parser.add_argument("--build-only", action="store_true", help="Prepare site files and exit")
    args = parser.parse_args()
    if args.port is not None and not 0 < args.port < 65536:
        parser.error("Choose a TCP port from 1 to 65535.")
    args.port, args.hd, node = select_host(args)
    if node is None:
        print("Reusing your running game server.")
        show(args.port, not args.no_open)
        return
    if args.build_only:
        return
    env = {k: v for k, v in os.environ.items() if k not in ("PUBLIC_ORIGIN", "TURN_URLS", "TURN_SECRET")}
    flags = ["--hd"] if args.hd else []
    server = subprocess.Popen([node, NETWORK / "server.mjs", "--port", str(args.port), *flags], env=env)
    try:
        for _ in range(100):
            if server.poll() is not None:
                raise SystemExit("The local room server closed unexpectedly.")
            if running(args.port, args.hd):
                break
            time.sleep(0.1)
        else:
            raise SystemExit("The local room server did not start.")
        print("Leave this window open while playing. Press Control-C to stop the server.")
        show(args.port, not args.no_open)
        return server.wait()
    finally:
        if server.poll() is None:
            server.terminate()
            server.wait()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from error
