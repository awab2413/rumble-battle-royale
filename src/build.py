from pathlib import Path
import json,sys,struct

from arc import lzh
from extract import u8, unpack
import patch_select,patch_stage,patch_hurt
content=Path(sys.argv[1])
base=lzh(next(unpack(b) for k,b in u8((content/'00000005.app').read_bytes()) if k.endswith('script.arc.cx')))
items=[]
for ix,(filename,orig) in enumerate(u8(base),1):
 name=Path(filename).stem
 data=orig
 for m in (patch_hurt,patch_stage,patch_select):data=m.patch(name,data)
 if data==orig:continue
 assert len(orig)==len(data)
 offset=struct.unpack_from('>I',base,32+ix*12+4)[0];assert base[offset:offset+len(orig)]==orig
 edits=[]
 for i in range(0,len(data),4):
  if data[i:i+4]!=orig[i:i+4]:
   if edits and edits[-1][0]+len(edits[-1][1])//2==i:edits[-1][1]+=data[i:i+4].hex()
   else:edits.append([i,data[i:i+4].hex()])
 items.append(dict(key=orig[:48].hex(),offset=offset,name=name,edits=edits))
items.sort(key=lambda a:a['offset'])
first=items[0]['offset']
for i in items:i['offset']-=first
print([(i['name'],hex(i['offset'])) for i in items])
Path('../patch.json').write_text(json.dumps(items))
