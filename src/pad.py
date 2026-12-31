from pathlib import Path
import json,struct,sys
def w(*vs):return struct.pack('>'+str(len(vs))+'I',*vs)
def branch(src,dest):return w(0x48000001|((dest-src)&0x3fffffc))
# Preassembled src/input.cpp (our controller adapter). Optional Zig rebuild.
def controller_writes(binary=None):
 code=binary.read_bytes() if binary is not None and binary.is_file() else bytes.fromhex(
  '3ca0801b1cc3000c60a319a07ca6186e8066000490a400007c632a787c67283890e4000480e600047ce718387c83237894e3000880e6'
  '000890a6000438a0002938e7000190e600087ca903a638a0000094a300044200fffc3ca03f803860000190a4001490a400184e800020')
 assert 0<len(code)<=0x19a0-0x18b4
 return [(0x1860,branch(0x1860,0x18a8)),(0x189c,branch(0x189c,0x18b4)),(0x18a8,w(0x38600000,0x90640000,0x4e800020)+code),(0x19a0,bytes(48))]

if __name__ == "__main__":
 writes=controller_writes(Path("pad.bin"))
 from extract import unpack
 dol=unpack((Path(sys.argv[1])/'00000001.app').read_bytes())
 mem=bytearray(0x800000)
 arr=struct.unpack_from('>54I',dol)
 for i in range(18):
  a=arr[18+i]-0x80000000;n=arr[36+i];p=arr[i];mem[a:a+n]=dol[p:p+n]
 data={'key':mem[0x1b1810:0x1b1840].hex(),'writes':[[k-0x1810,mem[k+0x1b0000:k+0x1b0000+len(v)].hex(),v.hex()] for k,v in writes]}
 Path('../pad.json').write_text(json.dumps(data))
