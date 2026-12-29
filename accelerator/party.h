#pragma once
// Pokémon Rumble WPSE01_01. Run only between frames of the local Dolphin
// helper. The input is the game's own CPiiPersonalData address for each toy.
#include <cstdint>
#include <cstring>
namespace party {
using u32=std::uint32_t;
using u8=unsigned char;
inline constexpr int SwitchFrames=48;
inline constexpr u32 Finish=0x1d001246, Defer=0x1d001242;
inline u8 *m1=nullptr,*m2=nullptr;
inline int bench[4]{},delay[4]{};
inline u32 reserve[4][2]{},sent[4]{},gates[4]{};
inline int ng=0;
inline u8* ptr(u32 p) {
 if((p&3)!=0)return nullptr;
 if(m1&&p>=0x80000000&&p<=0x817ffffc)return m1+(p-0x80000000);
 if(m2&&p>=0x90000000&&p<=0x93fffffc)return m2+(p-0x90000000);
 return nullptr;
}
inline u32 read(u32 p){
 u32 v;auto q=ptr(p);if(!q)return 0;
 std::memcpy(&v,q,4);return __builtin_bswap32(v);
}
inline void write(u32 p,u32 v){
 if(auto q=ptr(p)){v=__builtin_bswap32(v);std::memcpy(q,&v,4);}
}
inline u32 player(int i){return read(read(0x804b9000)+0x44+i*8);}
inline bool valid(u32 d){
 const auto c=read(d+4),dex=read(read(d+0x10))>>23;
 return ptr(d)&&ptr(d+0x7c)&&read(d)==d&&ptr(c)&&read(c+4)&&read(c+4)<10000
    &&dex&&dex<510&&read(d+0x54)&&read(d+0x54)<100000;
}
// The arena tick checks the last survivor at 0x1235. While more than one
// party is viable, a zero/one count returns for this tick via 0x1242, giving
// the normal player-change loop time to replace a KO'd actor. The original
// verdict script at 0x1246 resolves the final loss or simultaneous draw.
inline void gate(bool wait){
 const u32 target=wait?Defer:Finish;
 for(int i=0;i<ng;i++){
  const u32 prev=read(gates[i]);
  if(prev!=target&&(prev==Defer||prev==Finish))write(gates[i],target);
 }
}
inline bool init(u8*a,u8*b){
 m1=a;m2=b;ng=0;
 for(int i=0;i<4;i++){
  const u32 p=0x91c0d0b4u+i*0x78a0u;
  if(read(p-12)==0x19010002&&read(p-8)==0x40000001&&read(p-4)==0x0d000000&&
     (read(p)==Finish||read(p)==Defer)&&read(p+4)==0x1b00007b)gates[ng++]=p;
  bench[i]=delay[i]=0;sent[i]=reserve[i][0]=reserve[i][1]=0;
 }
 gate(false);
 return ng==4;
}
inline void set(int i,u32 second,u32 third){
 if(unsigned(i)>=4||ng!=4||sent[i])return;
 delay[i]=bench[i]=0;
 reserve[i][0]=reserve[i][1]=0;
 if(valid(second))reserve[i][bench[i]++]=second;
 if(valid(third)&&third!=second)reserve[i][bench[i]++]=third;
}
inline bool request(u32 pl,u32 next){
 if(!valid(next)||read(pl+0x30)||read(pl+0x34))return false;
 // Never hand the same shared toy to two players, including a simultaneous KO.
 for(int k=0;k<4;k++){
  const u32 p=player(k);
  if(p&&(read(p+0x28)==next||read(p+0x30)==next))return false;
 }
 write(next+0x6c,read(next+0x54));write(next+0x70,0);write(next+0x74,0);
 // Mirror the selector's temporary shared_ptr. NewPlayerPii consumes and
 // releases this reference at stage script 0x15bb. PiiChangeRequestCompleted
 // clears the request bit. The game handles effects, positioning and moves.
 const u32 ctrl=read(next+4);
 write(ctrl+4,read(ctrl+4)+1);write(pl+0x30,next);write(pl+0x34,ctrl);
 write(pl+4,read(pl+4)|2);
 return true;
}
inline void step(bool battle){
 // A pause freezes the KO countdown and keeps the pending verdict deferred.
 if(!battle)return;
 int alive=0;bool changing=false,hasBench=false;
 for(int i=0;i<4;i++){
  const u32 pl=player(i),obj=read(pl+0x60),d=read(pl+0x28);
  if(read(pl)!=0x803a9320||(read(pl+0x10)>>24)!=1)continue;
  if(sent[i]){
   if(d==sent[i]&&read(obj+0xfc)==d){
    sent[i]=0;delay[i]=0;reserve[i][0]=reserve[i][1];reserve[i][1]=0;bench[i]--;
   }else if(++delay[i]>180){
    // Fail closed if the game never acknowledges a requested change.
    bench[i]=0;sent[i]=0;
   }else {changing=true;alive++;continue;}
  }
  if(!valid(d)||read(obj+0xfc)!=d)continue;
  if(read(d+0x6c)){
   alive++;delay[i]=0;if(bench[i]>0)hasBench=true;
   continue;
  }
  if(!bench[i])continue;
  if(++delay[i]<SwitchFrames){alive++;changing=true;continue;}
  if(!request(pl,reserve[i][0])){bench[i]=0;continue;}
  sent[i]=reserve[i][0];delay[i]=0;changing=true;alive++;
 }
 gate((hasBench&&alive>=2)||changing);
}
}
