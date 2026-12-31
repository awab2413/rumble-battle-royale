"""In-place PvP patch for Pokémon Rumble USA WPSE01_01 NPpu scripts.

The battle stage sets shared variable ff:001b to 77 *after* creating two
or more players. All other sessions retain the Wii's original paths.
The five edits redirect instructions to short PKC blocks in an unreferenced
function, whose definition is skipped at 0343. No native game code, string
pools, script dimensions, function offsets or event bindings are relocated.
"""
import struct
from pathlib import Path

SIZES = {'CPlayerPii': (61741, 61272), 'CWaza': (27778, 27304)}
J = 0x1c000000
JF = 0x1d000000
BR = 0x1b00005f        # IsBattleRoyal()
MARKER = 0x19ff001b    # load ff:001b
ARENA = 0x4000004d     # int 77
EQ = 0x0b000000

# (site, displaced instruction, replacement block, skip target)
HOOKS = {
    'CWaza': [
        # Point to the game's own attack mask (256 | 128) for its
        # find/mergeFind* searches. 175f-176b already rejects the owner.
        (0x131c, 0x1b000060, (), 0x1328),
        # Player homing projectiles normally search only for CPU targets.
        # Use the 0x1c mask like non-player homing, retaining 15d5's owner test.
        (0x15cc, 0x40000100, (0x1900001c,), 0x15cd),
    ],
    'CPlayerPii': [
        # Auto-aim before creating CWaza uses a separate enemy-only mask.
        (0x2b5c, 0x40000100, (0x40000180,), 0x2b5d),
        # Enter the hostile-attacker branch (0 -> 5e) of damage callback 31ac.
        # Original HP calculation, resistances, hit effects and recoil stay in charge.
        (0x31cd, 0x1900005d, (), 0x31d3),
        # After normal KO effect and outline cleanup, use the original KO
        # wait loop, not the shared life deduction and replacement screen.
        (0x38ec, 0x1b0000e9, (), 0x3956),
    ]
}
# Verify the exact reused space before any replacement.
CAVE = bytes.fromhex(
    '1c00042120000000010200041b0000711d00035f190100014000000d0b000000'
    '1d00035c400000000a01000219010002400000040e0000001d00035c1c000357'
    '2e000000190100021f0000001c00034e19010002400000001b0000691f000000'
    '1c0003531b0002881f0000001c00034619ff0003400000000c0000001d000366'
    '1b0002881f0000001c00035f19010001'
)
def changes(name):
    """Yield replacements in PKC code words, shared by both hosts."""
    at=0x346
    for site,original,body,resume in HOOKS[name]:
        fallback = at+7+len(body)
        seq=[BR,JF|fallback,MARKER,ARENA,EQ,JF|fallback,*body,J|resume,original,J|(site+1)]
        if at+len(seq)>0x343+len(CAVE)//4:
            raise ValueError('script patch exceeded verified storage')
        yield site,[J|at]
        yield at,seq
        at+=len(seq)

def patch(name, data):
    name = Path(name).stem
    if name not in HOOKS:
        return data
    nbytes, codebytes = SIZES[name]
    if len(data)!=nbytes or data[:4]!=b'pk\x1a ' or struct.unpack_from('>I',data,8)[0]!=codebytes:
        raise ValueError(f'{name}: only original USA WPSE01_01 is supported')
    start=32+4*0x343
    if data[start:start+len(CAVE)]!=CAVE:
        raise ValueError(f'{name}: unexpected PKC function at word 0344')
    w=list(struct.unpack_from('>%dI'%(codebytes//4),data,32))
    for pc,ins in enumerate(w):
        if 0x344<=pc<0x421:
            continue
        if ins>>24 in (26,28,29,36,37,38,68) and 0x344<=(ins&0xffffff)<0x421:
            raise ValueError(f'{name}: reused routine referenced at {pc:04x}')
    for site,original,body,resume in HOOKS[name]:
        if w[site]!=original:
            raise ValueError(f'{name}: unexpected word at {site:04x}')
    for at,seq in changes(name):
        w[at:at+len(seq)]=seq
    return data[:32]+struct.pack('>%dI'%len(w),*w)+data[32+codebytes:]
