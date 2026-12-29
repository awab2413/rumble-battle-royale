#!/usr/bin/env python3
"""Build a self-contained, private host outside the source checkout."""
import argparse
import hashlib
import os
import platform
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent
HOME = Path.home()
DEFAULT_USER = HOME / "Library/Application Support/Dolphin"
CORE = "dolphin_libretro.dylib"
URL = "https://buildbot.libretro.com/nightly/apple/osx/arm64/latest/" + CORE + ".zip"
TESTED = {
    "39642ef959a30fb507320521cfcbc184e4d1c0db2e42a9eb0e4cc71ee6bac089",
    "09b84adc9770ae6a7b719ea99f0cbb62ce74e5e9882665cd440ac9dba7528586",
}
WAD_SHA = "3edf8518c33ea03a04a0c519ae586a29e9b40a32327be72623277773ac88f680"
TITLE = Path("Wii/title/00010001/57505345")
LAUNCH = "Play Free-for-all.command"

def check(ok, message):
    if not ok:
        raise SystemExit(message)

def run(folder, *args, timeout=180):
    subprocess.run(args, cwd=folder, check=True, timeout=timeout)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def core(acc, local):
    dest = acc / CORE
    if local:
        shutil.copyfile(local, dest)
    else:
        archive = acc / "core.zip"
        run(acc, "curl", "--fail", "--silent", "--show-error", "--location",
            "--proto", "=https", "--max-time", "100", "--retry", "2", URL, "-o", archive)
        with zipfile.ZipFile(archive) as z:
            dest.write_bytes(z.read(CORE))
        archive.unlink()
        check(digest(dest) in TESTED,
              "Libretro changed its nightly build. Supply a trusted local arm64 Dolphin core with --core. "
              "Downloaded SHA-256 " + digest(dest))
    run(acc, "lipo", "-verify_arch", "arm64", dest)
    dest.chmod(0o700)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wad", required=True, type=Path, help="Local USA WPSE01 WiiWare WAD")
    parser.add_argument("--dolphin-user", type=Path, default=DEFAULT_USER, help="Folder containing Wii/title")
    parser.add_argument("--dolphin-app", type=Path, help="Path to Dolphin.app")
    parser.add_argument("--core", type=Path, help="Use your own trusted arm64 Dolphin libretro dylib")
    parser.add_argument("--destination", type=Path, default=HOME / "Games/Rumble Battle Royale")
    parser.add_argument("--check", action="store_true", help="Validate inputs without installing")
    args = parser.parse_args()
    check(platform.system()=="Darwin" and platform.machine()=="arm64", "Hosting needs an Apple silicon Mac.")
    check(sys.version_info >= (3,9) and __debug__, "Run with Python 3.9+ without -O.")
    for exe in ("node","npm","clang++","lipo","curl"):
        check(shutil.which(exe), "Missing dependency " + exe + ". See README.md.")
    check(int(subprocess.check_output(["node","-p","process.versions.node.split('.')[0]"]))>=20,
          "Install Node.js 20 or newer.")
    check(Path("/opt/homebrew/opt/jpeg-turbo/lib/libturbojpeg.a").is_file(), "Run brew install jpeg-turbo.")
    if not Path("/opt/homebrew/bin/cloudflared").is_file():
        print("Online rooms need brew install cloudflared. Offline play still works.")
    app = args.dolphin_app or next((p for p in [Path("/Applications/Dolphin.app"),HOME/"Applications/Dolphin.app"] if p.exists()),None)
    check(app and (app/"Contents/Resources/Sys").is_dir(),"Install Dolphin.app or pass --dolphin-app.")
    wad = args.wad.expanduser().resolve()
    check(wad.is_file() and digest(wad)==WAD_SHA, "Expected the tested USA WPSE01 WAD. See README.md.")
    title = args.dolphin_user.expanduser().resolve() / TITLE
    content = title / "content"
    check(all((content/name).is_file() for name in ("00000001.app","00000005.app")),
          "Install the USA WAD in Dolphin or specify --dolphin-user. Expected " + str(content))
    data = title / "data"
    check((data/"savedata.bin").is_file() and (data/"savedata.bin").stat().st_size==212992,
          "A compatible Dolphin save is required. Expected " + str(data/"savedata.bin"))
    dst = args.destination.expanduser().resolve()
    check(dst != ROOT and ROOT not in dst.parents, "Choose a destination outside the repository.")
    check(not dst.exists(), "Installation already exists. Keep it and use its launcher or choose another destination.")
    if args.core:
        args.core=args.core.expanduser().resolve()
        check(args.core.is_file(),"Missing local Dolphin core.")
    if args.check:
        print("Host prerequisites found. Building tests the save and selector.")
        return
    os.umask(0o077)
    dst.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".rumble-build-",dir=dst.parent) as tmp:
        stage = Path(tmp)/"host"
        modes = stage/".player/modes"
        modes.mkdir(parents=True)
        for name in ("package.json","package-lock.json","accelerated.cjs","accelerated.js",
                     "common.js","play.html","ui.html","smoke.cjs"):
            shutil.copy2(ROOT/name,modes/name)
        for name in ("src","relay","accelerator"):
            shutil.copytree(ROOT/name,modes/name,ignore=shutil.ignore_patterns(
                "__pycache__","*.dSYM","*.bin","*.o","*.dylib","save","system","tmp","home",
                "select.state*","client","client.new","mod.h","names.h","*.png"))
        acc = modes/"accelerator"
        source = modes/"src"
        shutil.copy2(ROOT/LAUNCH,stage/LAUNCH)
        (stage/LAUNCH).chmod(0o700)
        for script in ("run","build"):
            (acc/script).chmod(0o700)
        shutil.copy2(ROOT/"PLAYING.txt",stage/"How to play.txt")
        game = stage/"Pokemon Rumble.wad"
        shutil.copyfile(wad,game)
        shutil.copytree(app/"Contents/Resources/Sys",acc/"system/dolphin-emu/Sys")
        shutil.copytree(data,acc/"save/User"/TITLE/"data")
        core(acc,args.core)
        run(modes,"npm","ci","--ignore-scripts","--no-audit","--no-fund")
        for script in ("pad.py","build.py"):
            run(source,sys.executable,script,content)
        run(source,sys.executable,"assets.py",content,acc)
        run(acc,sys.executable,"rebuild-header.py")
        run(acc,"./build")
        print("Preparing a local snapshot and testing the native selector…",flush=True)
        run(acc,"./run",game,"--prepare")
        for test in ("test_abilities","test_draw","test_rematch"):
            out=Path(tmp)/test
            run(acc,"clang++","-std=c++17","-O2",test+".cpp","-o",out)
            run(acc,out)
        run(modes,"node","smoke.cjs",timeout=90)
        stage.rename(dst)
    print("Ready. Open",dst/LAUNCH)

if __name__=="__main__":
    try:
        main()
    except (OSError,subprocess.SubprocessError,zipfile.BadZipFile) as exc:
        sys.exit("Setup failed. Original Dolphin files are unchanged. " + str(exc))
