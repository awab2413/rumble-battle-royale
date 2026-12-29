#!/usr/bin/env python3
"""Regenerate the local selector's names and pictures from WPSE01 (USA).

Usage: python3 assets.py /path/to/57505345/content /path/to/accelerator
Python 3.9+ standard library. Reads an installed title, never changes the game.
"""
import argparse
import json
from pathlib import Path
from struct import pack, unpack_from
import zlib


def require(valid):
    if not valid:
        raise ValueError("Unexpected game content. Check the installed USA WiiWare title.")


def archive(data):
    """Read U8 entries into memory. Never create paths from archive names."""
    require(data[:4] == b'U\xaa8-')
    root = unpack_from('>I', data, 4)[0]
    count = unpack_from('>I', data, root+8)[0]
    strings = root + count*12
    require(0 < count < 50000 and strings < len(data))
    folders = []
    for i in range(1, count):
        while folders and folders[-1][1] <= i:
            folders.pop()
        name_id, offset, length = unpack_from('>III', data, root+i*12)
        start = strings + (name_id & 0xffffff)
        name = data[start:data.index(b'\0', start)].decode()
        if name_id >> 24:
            folders.append((name, length))
        else:
            require(offset+length <= len(data))
            yield '/'.join([n for n, _ in folders] + [name]), data[offset:offset+length]


def lzh(data):
    """Decode the title's LZ + Huffman compressed archives."""
    size = int.from_bytes(data[1:4], 'little')
    require(data[0] == 0x40 and 0 < size <= 4*1024*1024)
    pos = 4

    def table(header, width):
        nonlocal pos
        end = pos + 4*(int.from_bytes(data[pos:pos+header], 'little') + 1)
        bits = ''.join(f'{v:08b}' for v in data[pos+header:end])
        pos = end
        return [0] + [int(bits[i:i+width], 2) for i in range(0, len(bits), width)]

    literal, distance = table(2, 9), table(1, 5)
    stream = ''.join(f'{v:08b}' for v in data[pos:])
    cursor = 0

    def symbol(tree, mask):
        nonlocal cursor
        index = 1
        while True:
            bit = int(stream[cursor])
            cursor += 1
            node = tree[index]
            index = 2*(index//2 + (node & (mask//2 - 1)) + 1) + bit
            if node & (mask >> bit):
                return tree[index]

    out = bytearray()
    while len(out) < size:
        code = symbol(literal, 256)
        if code < 256:
            out.append(code)
            continue
        width = symbol(distance, 16)
        back = 1
        if width:
            back += int('1'+stream[cursor:cursor+width-1], 2)
            cursor += width-1
        require(back <= len(out))
        length = code-253
        start = len(out)-back
        block = out[start:start+length]
        out.extend((block*(1+length//back))[:length])
    require(len(out) == size)
    return out


def names(messages):
    lines = []
    for entry, key in [('pokemon.bmg','monNames'), ('wazaname.bmg','moves')]:
        data = messages[entry]
        count, stride = unpack_from('>HH', data, 40)
        require(data[:8] == b'MESGbmg1' and stride == 8)
        base = data.index(b'DAT1')+8
        lines.append('static const char* const '+key+'[] = {')
        if key == 'monNames':
            lines.append('"?",')
        for i in range(count):
            start = base+unpack_from('>I', data, 48+i*stride)[0]
            name = data[start:start+80].decode('utf-16be', 'ignore').split('\0')[0]
            lines.append(json.dumps(''.join(c for c in name if c.isprintable()), ensure_ascii=False)+',')
        lines.append('};')
    return ('\n'.join(lines)+'\n').encode()


def rgba(data):
    """Decode the three tiled GX formats used by the title menu."""
    require(data[:4] == b'\x00\x20\xaf\x30')
    height, width, fmt, offset = unpack_from('>HHII', data, 20)
    require(0 < width <= 640 and 0 < height <= 480 and fmt in (0, 6, 14))
    tile = 4 if fmt == 6 else 8
    out = bytearray(width*height*4)

    def put(x, y, color):
        if x < width and y < height:
            start = (y*width+x)*4
            r,g,b,alpha = color
            if alpha == 0:
                r,g,b = 0,0,0
            out[start:start+4] = bytes((round(r),round(g),round(b),alpha))

    def rgb565(n):
        return tuple(v*255/m for v,m in [(n>>11,31), ((n>>5)&63,63), (n&31,31)])

    def blend(a,b,w):
        return tuple((x*w+y*(8-w))/8 for x,y in zip(a,b))

    # I4 intensity ramp after 8-bit premultiplied rendering on macOS.
    gray = (0,15,37,50,67,84,102,120,137,153,170,187,204,222,238,255)
    for y in range(0,height,tile):
        for x in range(0,width,tile):
            if fmt == 6:  # RGBA8, alpha/red and green/blue planes
                for n in range(16):
                    j = offset + n*2
                    put(x+n%4,y+n//4,(data[j+1],data[j+32],data[j+33],data[j]))
                offset += 64
            elif fmt == 0:  # I4
                for n in range(64):
                    v = ((data[offset+n//2] >> (0 if n&1 else 4)) & 15)
                    put(x+n%8,y+n//8,(gray[v],)*3 + (v*17,))
                offset += 32
            else:  # CMPR
                for sub in range(4):
                    first, second, bits = unpack_from('>HHI', data, offset)
                    offset += 8
                    a,b = rgb565(first),rgb565(second)
                    colors = [a+(255,), b+(255,)]
                    if first > second:
                        colors += [blend(a,b,w)+(255,) for w in (5,3)]
                    else:
                        colors += [blend(a,b,4)+(alpha,) for alpha in (255,0)]
                    for n in range(16):
                        put(x+sub%2*4+n%4, y+sub//2*4+n//4, colors[(bits>>(30-2*n))&3])
    return width, height, out


def png(width, height, pixels):
    def chunk(tag, data):
        return pack('>I',len(data)) + tag + data + pack('>I',zlib.crc32(tag+data))
    rows = b''.join(b'\0'+pixels[i:i+4*width] for i in range(0,len(pixels),4*width))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR',pack('>IIBBBBB',width,height,8,6,0,0,0))
            + chunk(b'sRGB', b'\0') + chunk(b'IDAT',zlib.compress(rows)) + chunk(b'IEND',b''))


def generate(content, output):
    source = (content / '00000005.app').read_bytes()
    wanted = {'en_US/msg.arc.cx','title2d.arc.cx','en_US/title2d.arc.cx'}
    files = {k:dict(archive(lzh(v))) for k,v in archive(source) if k in wanted}
    require(set(files) == wanted)
    result = {'names.h':names(files['en_US/msg.arc.cx'])}
    for stem in ('title_back','logo_fore','logo_mask'):
        group = 'title2d.arc.cx' if stem == 'title_back' else 'en_US/title2d.arc.cx'
        result[stem+'.png'] = png(*rgba(files[group]['arc/timg/'+stem+'.tpl']))
    output.mkdir(parents=True,exist_ok=True)
    for filename, data in result.items():
        (output/filename).write_bytes(data)
    print('Generated', ', '.join(result), 'in', output)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('content',type=Path)
    parser.add_argument('output',type=Path)
    args = parser.parse_args()
    generate(args.content,args.output)
