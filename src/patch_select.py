"""WPSE01 Terminal patch. All addresses are .pkc code-word indexes.

The stock Terminal fades in, creates player objects and runs its UI. Show the
same multiplayer entry dialog used by CItem_multi. Preserve the game's normal
per-frame replacement, controller, and pause processing. After the players
have closed their menus and at least two live player objects have settled,
use the game's BeginStage to enter the active Battle Royale arena.

No save or persistent flag writes are added. The version-specific code cave
is the Terminal's unreachable copy of the Battle Royale NPC wave generator.
"""
import re, struct

# 1 = original pre-battle lobby, 2 = arena, 0 = selector only (testing).
MAP_INDEX = 2

def layout(name):
    lobby = name == 'battle_01' and MAP_INDEX == 2
    step = -2 if name == 'terminal_03' or lobby else 0
    return lobby,0x15a3,0x15a5,0x15de+step,0x1b35+step

def patch(name, data):
    lobby,head,body,tail,cave = layout(name)
    if not lobby and not re.fullmatch(r'terminal_(?:[CABS]01|03)',name):
        return data
    if data[:4] != b'pk\x1a ':
        raise ValueError('Unexpected .pkc format: '+name)
    n = struct.unpack_from('>I', data, 8)[0]//4
    words = list(struct.unpack_from('>%dI'%n, data, 32))
    if (words[head:head+4] != [0x40000001,0x1d000000+tail+1,0x1a0014ce,0x1f000000] or
        words[tail-2:tail+1] != [0x1b000288,0x1f000000,0x1c000000+head] or
        words[0x1571:0x1574] != [0x1b00005f,0x1d001575,0x1a000000+cave-2] or
        words[cave-2] != 0x20000000 or words[cave-1]!=0x0100000e):
        raise ValueError('Unexpected Terminal routine layout: '+name)
    for at,seq in changes(name):
        words[at:at+len(seq)]=seq
    result = bytearray(data)
    struct.pack_into('>%dI'%n,result,32,*words)
    return bytes(result)

def changes(name):
    """Yield replacements in PKC code words, shared by both hosts."""
    lobby,head,body,tail,cave = layout(name)
    out=[];labels={};refs=[]
    def mark(label):
        labels[label]=cave+len(out)
    def branch(op,label):
        refs.append((len(out),label));out.append(op<<24)
    def native(i):
        return 0x1b000000+i
    def number(i):
        return 0x40000000+i
    drop=0x1f000000
    def run(i):
        out.extend([native(i),drop])
    def reject_if_true():
        out.append(0x11000000)
        branch(0x1d,'blocked')
    # Local 1 holds the old Z coordinate, dead once the main loop starts.
    reset=[number(0),0x0a010001]
    mark('open')
    out.extend(reset)
    run(0x288)                        # Yield an initialized frame
    if not lobby:
        run(0x06f)                    # Pause
        run(0x06b)                    # ShowMultiPlayerEntrance
    out.append(0x1c000000+body)       # Update requests using original game code
    mark('poll')
    if not lobby:
        out.append(native(0x06c));reject_if_true()
    out.extend([0x19010001,number(1),0x05000000,0x0a010001])
    out.extend([0x19010001,number(20),0x0f000000]) # >= 20 frames
    branch(0x1d,'next')
    out.extend([native(0x05c),native(0x0e5),native(0x05c),native(0x0e6),
                number(7),number(2 if lobby else 1),native(0x05d)]) # MakeMapID
    run(0x0eb if lobby else 0x0bf)     # ChangeMap or BeginStage per CEvent_warp
    mark('wait')
    run(0x288)
    branch(0x1c,'wait')
    mark('blocked')
    out.extend(reset)
    mark('next')
    out.append(0x1c000000+body)
    for i,label in refs:out[i]|=labels[label]
    assert len(out)<=0x88
    yield head,[0x1c000000+labels['open']]
    yield tail,[0x1c000000+(labels['poll'] if MAP_INDEX else body)]
    yield cave,out
