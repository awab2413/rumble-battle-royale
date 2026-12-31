"""Build the optional, local-only Apple silicon backend. No game or save input."""
import hashlib
import json
from pathlib import Path
import platform
import subprocess
import sys
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUTPUT = ROOT / ".player" / "mac"
CORE = "dolphin_libretro.dylib"
URL = "https://buildbot.libretro.com/nightly/apple/osx/arm64/latest/" + CORE + ".zip"
# The arm64 libretro build tested with the fresh US v1 selector and the
# browser mod. This is a separate allowlist from the desktop save importer.
DIGEST = "6e7978ebf3dbf912f172d2dfa434cd72e00a50f8d71fd8d6446c2d89e88f1b98"


def check_core(data):
    if hashlib.sha256(data).hexdigest() != DIGEST:
        raise ValueError("This Dolphin core doesn't match the tested Mac build. "
                         "Use python3 browser/serve.py to host inside Chrome.")


def runtime():
    dest = OUTPUT / CORE
    if dest.exists():
        check_core(dest.read_bytes())
        return
    print("Downloading the pinned open-source Mac Wii runtime…", flush=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT) as tmp:
        archive = Path(tmp) / "core.zip"
        subprocess.run(["curl", "--fail", "--location", "--proto", "=https",
                        "--max-time", "120", "--retry", "2", "--silent", "--show-error",
                        "--output", archive, URL], check=True)
        with zipfile.ZipFile(archive) as files:
            if files.getinfo(CORE).file_size > 64 * 1024 * 1024:
                raise ValueError("Unexpected Mac runtime archive.")
            data = files.read(CORE)
        check_core(data)
        source = Path(tmp) / CORE
        source.write_bytes(data)
        source.replace(dest)


def build(node, pad, scripts):
    if sys.platform != "darwin" or platform.machine() != "arm64":
        raise ValueError("Mac acceleration requires Apple silicon. Run python3 browser/serve.py on other platforms.")
    prefix = Path(node).resolve().parents[1]
    include = prefix / "include" / "node"
    if not (include / "node_api.h").is_file():
        raise ValueError("Use Node.js with its development headers for Mac acceleration.")
    OUTPUT.mkdir(mode=0o700, parents=True, exist_ok=True)
    runtime()
    sources = [HERE / "core.cpp", HERE / "video.h", ROOT / "accelerator" / "libretro.h"]
    tag = hashlib.sha256(b"".join(s.read_bytes() for s in sources) + DIGEST.encode()).hexdigest()
    target, stamp = OUTPUT / "rumble.node", OUTPUT / "build-id"
    if not target.exists() or not stamp.exists() or stamp.read_text() != tag:
        print("Compiling the Mac video and controller bridge…", flush=True)
        flags = []
        for name in ("OpenGL", "CoreVideo", "IOSurface", "VideoToolbox", "CoreMedia", "CoreFoundation"):
            flags.extend(["-framework", name])
        with tempfile.TemporaryDirectory(dir=OUTPUT) as tmp:
            library = Path(tmp) / "rumble.node"
            subprocess.run(["xcrun", "clang++", "-I", ROOT / "accelerator", "-I", include,
                            "-std=c++17", "-O2", "-Wno-deprecated-declarations", *flags,
                            "-Wl,-rpath,@loader_path", "-bundle", "-undefined", "dynamic_lookup",
                            sources[0], OUTPUT / CORE, "-o", library], check=True)
            library.replace(target)
        stamp.write_text(tag)
    # Keep native module resolution local to this build. In an iCloud
    # checkout even reading the unrelated root manifest can block boot.
    with tempfile.TemporaryDirectory(dir=OUTPUT) as tmp:
        for name, values in (("package.json", {"private": True, "type": "commonjs"}),
                             ("rules.json", {"pad": pad, "scripts": scripts})):
            staged = Path(tmp) / name
            staged.write_text(json.dumps(values))
            staged.replace(OUTPUT / name)
