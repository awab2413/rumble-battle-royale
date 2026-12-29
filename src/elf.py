from pathlib import Path
import struct
d=Path('pad.o').read_bytes()
assert d[:6]==b'\x7fELF\x01\x02'
start=struct.unpack_from('>I',d,32)[0];size,n,t=struct.unpack_from('>HHH',d,46)
sects=[struct.unpack_from('>10I',d,start+size*i) for i in range(n)]
def read(s):return d[s[4]:s[4]+s[5]]
table=read(sects[t])
for s in sects:
 name=table[s[0]:].split(b'\0')[0];print(name,s[5])
 assert name!=b'.rela.text'
 if name==b'.text': Path('pad.bin').write_bytes(read(s))
