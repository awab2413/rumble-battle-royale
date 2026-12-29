import json, pathlib
P=pathlib.Path(__file__).resolve().parents[1]
mapping,scripts=[json.loads((P/f).read_text()) for f in ('pad.json','patch.json')]
def lit(x):return '"'+''.join('\\x'+x[i:i+2] for i in range(0,len(x),2))+'"'
with open(P/'accelerator'/'mod.h','w') as f:
 def w(s):print(s,file=f)
 w('''#pragma once
#include <cstring>
#include <cstdio>
#include <atomic>
#include <cstdint>
namespace rumble {
static std::atomic<unsigned> buttons[4];
static std::atomic<int> updates{0};
static unsigned char *slot=nullptr,*pkc=nullptr;
static int activeFrame=-1;
inline void sample(){
 if(!slot)return;
 for(int i=0;i<4;i++){unsigned v=__builtin_bswap32(buttons[i].load());std::memcpy(slot+12*i,&v,4);}
 unsigned n;std::memcpy(&n,slot+8,4);updates=__builtin_bswap32(n);
}
}
inline void pad(int player,int value){
 if(unsigned(player)<4)rumble::buttons[player]=value;
}
inline int tick(){return rumble::updates.load();}
inline void patch(unsigned char* ram,size_t bytes,int viFrame){
 using namespace rumble;
 if(!ram||bytes<0x1b19d0)return;
 auto p=ram+0x1b1810;
 auto match=[](auto a,const char*b,size_t n){return std::memcmp(a,b,n)==0;};
 if(slot==p+0x190)sample();
 if(!slot && match(p,'''+lit(mapping['key'])+',48) &&')
 w(' && '.join(f'match(p+{o},{lit(x)},{len(x)//2})' for o,x,y in mapping['writes'])+'){')
 for o,x,y in reversed(mapping['writes']):w(f'std::memcpy(p+{o},{lit(y)},{len(y)//2});')
 w('''slot=p+0x190;sample();fprintf(stderr,"\\nWPSE controllers ready at vi=%d\\n",viFrame);
 }
 if(pkc||viFrame%6!=0)return;
 auto key='''+lit(scripts[0]['key'])+';')
 size=max(s['offset']+max(k+len(b)//2 for k,b in s['edits']) for s in scripts)
 w(f'if(bytes<{size})return; for(auto q=ram;q<=ram+bytes-{size};q+=32){{')
 w('if(!match(q,key,8)||!match(q,key,48))continue;')
 for s in scripts[1:]:w(f'if(!match(q+{s["offset"]},{lit(s["key"])},48))continue;')
 for s in scripts:
  for k,b in s['edits']:w(f'std::memcpy(q+{s["offset"]+k},{lit(b)},{len(b)//2});')
 w('''pkc=q;fprintf(stderr,"\\nWPSE PvP scripts in %zu MiB offset %zx at vi=%d\\n",bytes>>20,size_t(q-ram),viFrame);return;
 }
}''')
