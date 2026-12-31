"""Fetch only the pinned browser runtime. No game files are build inputs."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
REVISION = "a907b37f3b9d9d81df68fa676adf6dc95035a1e3"
ORIGIN = "https://github.com/dougchansan/wasm-dolphin.git"
CACHE = HERE.parent / ".player" / ("wasm-dolphin-" + REVISION[:12])
FILES = {name: checksum for checksum, name in
         (line.split("  ", 1) for line in (HERE / "runtime.sha256").read_text().splitlines())}


def verify(base):
    """Check every imported script, worker, license and core before staging."""
    for name, checksum in FILES.items():
        source = base / name
        if (source.is_symlink() or not source.is_file() or
                hashlib.sha256(source.read_bytes()).hexdigest() != checksum):
            raise ValueError(f"Unexpected or missing wasm-dolphin file {source}. "
                             f"Use an LF checkout at {REVISION}.")


def fetch(cache=CACHE):
    if cache.exists():
        verify(cache)
        return cache
    if not shutil.which("git"):
        raise SystemExit("Install Git, or pass a local wasm-dolphin checkout with --runtime.")
    print("Downloading the open-source Wii runtime for this browser…", flush=True)
    cache.parent.mkdir(parents=True, exist_ok=True)
    # The source project contains many unrelated experiments and examples.
    # Fetch the tree and only the blobs listed in our manifest, in one batch.
    with tempfile.TemporaryDirectory(dir=cache.parent) as parent:
        work = Path(parent) / "upstream"
        work.mkdir()

        def git(*args, stdin=None):
            subprocess.run(["git", "-c", "core.autocrlf=false", *args], check=True, cwd=work,
                           input=stdin, text=True,
                           env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})

        git("init", "--quiet")
        git("remote", "add", "origin", ORIGIN)
        git("fetch", "--quiet", "--depth=1", "--filter=blob:none", "--no-tags", "origin", REVISION)
        git("sparse-checkout", "set", "--no-cone", "--stdin",
            stdin="".join(f"/{name}\n" for name in FILES))
        git("checkout", "--detach", "--quiet", "FETCH_HEAD")
        verify(work)
        shutil.rmtree(work / ".git")
        work.rename(cache)
    return cache
