"""Compare in memory with the desktop name generator and PKC patches."""
import hashlib
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import prepare
import arc
import assets
import extract
import patch_hurt
import patch_select
import patch_stage


def digest(data):
    return hashlib.sha256(data).hexdigest()


def tables(messages):
    # Read the actual generated C++ arrays, including the species placeholder.
    header = assets.names(messages).decode()
    result = {}
    for key in ('monNames', 'moves'):
        body = header.split(key + '[] = {\n', 1)[1].split('};', 1)[0]
        lines = [json.loads(row.removesuffix(',')) for row in body.splitlines()]
        encoded = json.dumps(lines, ensure_ascii=False, separators=(',', ':')).encode()
        result[key] = [len(lines), digest(encoded)]
    return result


def reference(app):
    files = dict(assets.archive(app.read_bytes()))
    messages = dict(assets.archive(assets.lzh(files['en_US/msg.arc.cx'])))
    result = tables(messages)

    # Follow src/build.py through its native patch(name, data) calls. Hash
    # the entire result to include untouched scripts, padding and metadata.
    base = arc.lzh(extract.unpack(files['script.arc.cx']))
    output = bytearray(base)
    changed = {}
    for ix, (filename, original) in enumerate(extract.u8(base), 1):
        name = Path(filename).stem
        data = original
        for patch in (patch_hurt, patch_stage, patch_select):
            data = patch.patch(name, data)
        if data == original:
            continue
        offset = struct.unpack_from('>I', base, 32 + ix * 12 + 4)[0]
        assert len(data) == len(original) and base[offset:offset + len(data)] == original
        output[offset:offset + len(data)] = data
        changed[name] = [offset, digest(data)]
    result.update(original=digest(base), patched=digest(output), changed=changed)
    return result


if __name__ == '__main__':
    if len(sys.argv) == 1:
        print(json.dumps(prepare.script_writes()))
    else:
        print(json.dumps(reference(Path(sys.argv[1]))))
