"""In-place US WiiWare Pokémon Rumble script mod. Use patch(name, raw_pkc).
No ROM or save handling. Only the four combat stages are targeted.
"""
from pathlib import Path
from struct import unpack_from, pack_into

STAGES = {'battle_02', 'battle_04', 'battle_06', 'battle_08'}
ARENA_WAVE = 77 # shared with the PvP hit and knockout callbacks
START = 0x11bd
STOP = 0x1289
RESULT_TEXT = '\0KO\0P{1} WON\0'.encode('utf-16be')

def build():
    # All addresses are absolute instruction words in the original script.
    code, labels, fixups = [], {}, []
    def emit(*words): code.extend(words)
    def mark(tag): labels[tag] = START + len(code)
    def branch(tag, op=28):
        fixups.append((len(code),tag))
        emit(op<<24)
    def jf(tag): branch(tag,29)
    def call(i): return 0x1a000000 | i
    def native(i): return 0x1b000000 | i
    def get(i): return 0x19000000 | i
    def store(i): return 0x0a000000 | i
    def imm(i): return 0x40000000 | (i & 0xffffff)
    def fn(locals, args=0): emit(0x20000000,0x01000000 | (args<<16) | locals)
    drop, ret = 0x1f000000, 0x1e000000
    eq, ne, gt, lt, add, sub = 0x0b000000,0x0c000000,0x0d000000,0x0e000000,0x05000000,0x06000000
    idx,mon,n,slot = 0x10000,0x10001,0x10002,0x10003
    wave = 0xff001b
    # 0x11bd used to define the overworld generator registration function.
    # None of these four arena scripts has a reference to that function.
    # 0x11bc still skips this entire block during normal initialisation.
    mark('start')
    fn(3)
    emit(get(0x236),imm(1),gt) # Game's own spawned player count.
    jf('spawn_solo')
    emit(imm(ARENA_WAVE),store(wave),get(0x236),imm(1),sub,native(0xb4),drop)
    # Keep the original player objects, give them opposite starts.
    for i,(z,x,angle) in enumerate([(0,-3,90),(0,3,270),(-3,0,0),(3,0,180)]):
        emit(imm(i),native(0x220),store(mon),get(mon))
        jf('next'+str(i))
        emit(get(mon),imm(z),imm(x),native(0x180),drop,get(mon),imm(angle),native(0x17e),drop)
        mark('next'+str(i))
    emit(imm(0),ret)
    mark('spawn_solo')
    emit(call(0x1b31),ret)

    # The normal stage main loop invokes this after processing each player.
    mark('tick')
    fn(4)
    emit(get(wave),imm(ARENA_WAVE),eq)
    jf('tick_solo')
    emit(native(0x71)) # Avoid polling during selector and pause transitions.
    jf('count')
    emit(imm(0),ret)
    mark('count')
    emit(imm(0),store(n),imm(0),store(idx))
    mark('loop')
    emit(get(idx),native(0x221))
    jf('next')
    emit(get(idx),native(0x220),store(mon),get(mon),native(0x16a))
    jf('next')
    emit(get(mon),native(0x227),imm(0),gt)
    jf('next')
    emit(get(n),imm(1),add,store(n),get(idx),imm(1),add,store(slot))
    mark('next')
    emit(get(idx),imm(1),add,store(idx),get(idx),imm(4),lt)
    branch('loop',36)
    emit(get(n),imm(1),gt)
    jf('finish')
    # The game awards time for KO'ing AI rivals. They are absent here.
    # Keep a long duel going until a player wins.
    emit(native(0x7b),imm(10),lt)
    jf('refresh')
    emit(imm(50),native(0x79),drop)
    mark('refresh')
    emit(get(n),imm(1),sub,native(0xb4),drop,imm(0),ret)
    mark('tick_solo')
    emit(call(0x1a1d),ret)
    # The game normally gives prize money, progress flags and extra stages.
    # In this private match, announce the result in the normal message window
    # and return to the Terminal via the standard 0/0 EndStage exit.
    mark('finish')
    emit(native(0x7a),drop,native(0x7e),drop,native(0x6f),drop,get(n))
    jf('draw')
    emit(0x43000002,get(slot),0x280000fd,2)
    branch('message')
    mark('draw')
    emit(0x43000001)
    mark('message')
    emit(native(0x7f),drop)
    mark('wait')
    emit(native(0x83))
    branch('unpause',36)
    emit(native(0x288),drop)
    branch('wait')
    mark('unpause')
    emit(native(0x70),drop,imm(1),imm(30),call(3),drop)
    emit(native(0x5c),native(0xe5),native(0x5c),native(0xe6),imm(0),imm(1),
         native(0x5d),imm(0),imm(0),native(0xc0),drop)
    mark('end')
    emit(native(0x288),drop)
    branch('end')
    # Suppress the CPU rival preview only if several controllers are enabled.
    mark('intro')
    fn(1,1)
    emit(imm(0),native(0x221))
    for i in (1,2,3): emit(imm(i),native(0x221),add)
    emit(imm(1),gt)
    jf('intro_solo')
    emit(imm(0),ret)
    mark('intro_solo')
    emit(get(idx),call(0x422),ret)
    for pc,tag in fixups: code[pc]|=labels[tag]
    assert len(code)<=STOP-START, len(code)
    return code,labels

def changes():
    """Yield replacements in PKC code words, shared by both hosts."""
    code,labels=build()
    yield START,code
    for pc,target in [(0x1573,'start'),(0x15d8,'tick'),(0x1d61,'intro')]:
        yield pc,[0x1a000000|labels[target]]

def patch(name,data):
    if Path(name).stem not in STAGES: return data
    header = unpack_from('>8I',data)
    if header != (0x706b1a20,1024,30124,26,3,681,35,0):
        raise ValueError('Unsupported arena script '+name)
    words=list(unpack_from('>%dI'%(header[2]//4),data,32))
    for pc,old in [(0x11bc,0x1c001289),(0x11bd,0x20000000),(0x11be,0x01160017),
                   (0x1573,0x1a001b31),(0x15d8,0x1a001a1d),(0x1d61,0x1a000422)]:
        if words[pc]!=old: raise ValueError(f'{name} unsupported word {pc:x}')
    for word in words:
        if word>>24 in (26,68) and START<=word&0xffffff<STOP:
            raise ValueError('Unexpected generator reference')
    for at,seq in changes():
        words[at:at+len(seq)]=seq
    result=bytearray(data)
    pack_into('>%dI'%len(words),result,32,*words)
    off=32+header[2]
    if result[off:off+26].decode('utf-16be')!='\0???\0{1} {2}\0':
        raise ValueError('Unexpected string table')
    result[off:off+26]=RESULT_TEXT
    assert len(result)==len(data)
    return bytes(result)
