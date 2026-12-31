"""Build the browser version without reading a game file or a save."""
import argparse
import json
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path
import runtime

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "src"))
from pad import controller_writes
import patch_hurt
import patch_stage
import patch_select
from net.stage import stage as stage_network

WORKER = "src/upstream-discio-worker.js"
RESOLUTION = 2


def hd_output(scale):
    # The pinned core emits its final present in 640 x 480 coordinates,
    # even with a high-resolution EFB/XFB. Scale *only* that backbuffer.
    # The Wii's own render targets and texture copies have their own sizes.
    return [
        ("const WGPU_BACKBUFFER_W = 640;", f"const WGPU_BACKBUFFER_W = {640 * scale};"),
        ("const WGPU_BACKBUFFER_H = 480;", f"const WGPU_BACKBUFFER_H = {480 * scale};"),
        ("const vx = f32[recWord + 1], vy = f32[recWord + 2];\n"
         "            const vw = f32[recWord + 3], vh = f32[recWord + 4];",
         f"const scale = passFbId === 0 ? {scale} : 1;\n"
         "            const vx = f32[recWord + 1] * scale, vy = f32[recWord + 2] * scale;\n"
         "            const vw = f32[recWord + 3] * scale, vh = f32[recWord + 4] * scale;"),
        ("if (sx > passW) sx = passW;",
         f"if (passFbId === 0) {{ sx *= {scale}; sy *= {scale}; sw *= {scale}; sh *= {scale}; }}\n"
         "            if (sx > passW) sx = passW;"),
    ]


def script_writes():
    """Compile the mod's instructions only. A game file is never a build input."""
    def words(changes):
        return [[32 + 4 * pc, list(struct.pack(f">{len(opcodes)}I", *opcodes))]
                for pc, opcodes in changes]

    edits = {name: words(patch_hurt.changes(name)) for name in patch_hurt.HOOKS}
    stage = words(patch_stage.changes())
    stage.append([32 + 30124, list(patch_stage.RESULT_TEXT)])
    for name in sorted(patch_stage.STAGES):
        edits[name] = stage
    for name in ("battle_01", "terminal_03", "terminal_A01", "terminal_B01",
                 "terminal_C01", "terminal_S01"):
        edits[name] = words(patch_select.changes(name))
    return edits


def pad_writes():
    return [[addr - 0x1810, list(code)] for addr, code in controller_writes()]


def prepare(base=None):
    output = ROOT / ".player" / "browser"
    if base is None:
        base = runtime.fetch()
    else:
        base = base.resolve()
        runtime.verify(base)
    output.parent.mkdir(parents=True, exist_ok=True)
    # A failed build must leave the running host usable. Replace files only
    # after the guest bundle succeeds. Replacing also avoids downloading an
    # evicted iCloud copy of an old generated file just to overwrite it.
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp)
        build_site(base, stage)
        for source in stage.rglob("*"):
            if source.is_file():
                dest = output / source.relative_to(stage)
                dest.parent.mkdir(parents=True, exist_ok=True)
                source.replace(dest)
    print(output)


def build_site(base, output):
    # Only browser runtime files. No local game images, caches, saves, or parent project files.
    for name in runtime.FILES:
        if name == WORKER:
            continue
        dest = output / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(base / name, dest)

    worker = (base / WORKER).read_text()
    for before, after in [
        *hd_output(RESOLUTION),
        # WAD-specific translations can be cached within this browser profile.
        # Never request a game-specific compiled cache from a server.
        ("const seeded = await maybeSeedIdbFromPrebuiltCache(coreUrl, buildFingerprint);",
         "const seeded = 0;"),
        # A default GameCube controller steals seat one from our Wii Remotes.
        ("  api.coreInit?.();",
         "  moduleInstance.FS.mkdirTree('/dolphin-user/Config');\n"
         "  moduleInstance.FS.writeFile('/dolphin-user/Config/Dolphin.ini', "
         "'[Core]\\nSIDevice0 = 0\\nSIDevice1 = 0\\nSIDevice2 = 0\\nSIDevice3 = 0\\n');\n"
         "  moduleInstance.FS.writeFile('/dolphin-user/Config/GFX.ini', "
         f"'[Settings]\\nInternalResolution = {RESOLUTION}\\n"
         "[Enhancements]\\nForceTrueColor = True\\nDisableCopyFilter = True\\n');\n"
         "  api.coreInit?.();"),
        ("const accepted = api.mountDisc(path);",
         "const accepted = await verifiedRumble(file);"),
        ("coreBoot.accepted = Boolean(api.bootDisc(path));",
         "coreBoot.accepted = Boolean(api.bootDisc(path));\n"
         "    if (coreBoot.accepted) connectRumble().catch(reportRumbleFailure);"),
    ]:
        if worker.count(before) != 1:
            raise SystemExit("Browser worker changed, verify the WiiWare boot path.")
        worker = worker.replace(before, after)
    patch = pad_writes()
    adapter = (HERE / "controller.js").read_text().replace("/*PAD_WRITES*/[]", json.dumps(patch))
    adapter = adapter.replace("/*SCRIPT_WRITES*/{}", json.dumps(script_writes(), separators=(',', ':')))
    (output / WORKER).write_text("\n".join((worker, adapter)))
    for folder in ("battle", "game", "bootstrap", "controls", "menu", "catalog", "arena", "ui-sound"):
        (output / folder).mkdir(parents=True, exist_ok=True)
        for path in (HERE / folder).glob("*.mjs"):
            shutil.copyfile(path, output / folder / path.name)
    stage_network(output)
    for name in ("player.js", "mac-player.mjs", "entry.mjs", "guest.mjs", "interface.mjs", "hosting.mjs", "share.mjs",
                 "style.css", "controls/touch.css"):
        shutil.copyfile(HERE / name, output / name)
    # Share the original launcher styling without loading its desktop transport.
    desktop = (ROOT / "play.html").read_text()
    lobby = desktop.split("<style>", 1)[1].split("main{height:100vh", 1)
    if len(lobby) != 2 or "#lobby" not in lobby[0]:
        raise SystemExit("The desktop lobby layout changed. Check play.html.")
    (output / "lobby.css").write_text(lobby[0])
    styles = ("lobby.css", "style.css", "controls/touch.css")
    links = "\n  ".join(f'<link rel="stylesheet" href="./{name}">' for name in styles)
    html = (HERE / "index.html").read_text().replace("__ROOM_FRAGMENT__", "")
    html = html.replace("<!--GUEST_CSS-->", links)
    html = html.replace("<!--GUEST_JS-->", '<script type="module" src="./entry.mjs"></script>')
    (output / "index.html").write_text(html)
    subprocess.run(["node", HERE / "net/build-template.mjs", output], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", nargs="?", type=Path, help="Optional local pinned wasm-dolphin checkout")
    try:
        prepare(parser.parse_args().runtime)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        raise SystemExit(str(exc)) from exc
