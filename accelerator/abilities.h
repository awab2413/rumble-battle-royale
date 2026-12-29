#pragma once
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <cstdio>

// WPSE01_01. Runs only at the emulator's frame boundary, after the arena
// selection state has been restored. The CPlayerPii bytecode remains in MEM2.
namespace abilities {
using U=std::uint32_t;
inline constexpr U Protect=8192, Sprint=16384;
inline constexpr int GuardFrames=60, GuardCycle=300, Capacity=180;
struct Meter {
 int shield=0,cooldown=0,energy=Capacity;
 bool locked=false,sprinting=false;
 int recovery=0,half=0;
 bool down=false;
};
inline Meter state[4]{};
inline unsigned char *code=nullptr;
constexpr U Hurt=0x366,Move=0x380,Effect=0x3a0;
constexpr U IMM=0x40000000,J=0x1c000000,JF=0x1d000000,SELF=0x27000000;
inline void put(U pc,U value) {
 U big=__builtin_bswap32(value);std::memcpy(code+pc*4,&big,4);
}
inline U read(const unsigned char*at,U pc) {
 U big;std::memcpy(&big,at+4*pc,4);return __builtin_bswap32(big);
}
inline void writeFlags(int i,bool guard,bool speed) {
 if(!code)return;
 const U slot=2+6*i,none=IMM|127;
 put(Hurt+slot,guard ? IMM|i:none);
 put(Effect+slot,guard ? IMM|i:none);
 put(Move+slot,speed ? IMM|i:none);
}
inline void reset(){
 for(int i=0;i<4;i++){
  state[i]=Meter{};
  writeFlags(i,false,false);
 }
 code=nullptr;
}
// Unreferenced function skipped at 0x343. The PvP routing hooks use
// 0x346..0x361, the abilities consume 0x366..0x3cd. Compare player index
// directly so neither the shared match state nor the Wii inputs are reused.
inline void compare(U base,U enabled) {
 for(U i=0;i<4;i++){
  U at=base+6*i;
  put(at,SELF);put(at+1,0x1b0001de);put(at+2,IMM|127);
  put(at+3,0x0b000000);put(at+4,JF|(at+6));put(at+5,J|enabled);
 }
}
inline bool bind(unsigned char* ram,std::size_t bytes){
 if(!ram||bytes!=0x4000000)return false;
 constexpr U offset=0x1bdde20;
 unsigned char* p=ram+offset;
 if(read(p,0)!=0x706b1a20||read(p,2)!=61272)return false;
 p+=32;
 if(read(p,0x343)!=(J|0x421)||read(p,0x31b1)!=0x1a000a4c||
    read(p,0x295b)!=0x1b0001de||read(p,0x295d)!=0x0a000044||
    read(p,0x37fc)!=0x1a001dc0||read(p,0x35b9)!=0x19010003)return false;
 if(read(p,0x31b0)==(J|Hurt)&&read(p,0x37fe)==(J|Move)&&read(p,0x295a)==(J|Effect)){
  code=p;for(int i=0;i<4;i++)writeFlags(i,false,false);
  return true;
 }
 if(read(p,0x31b0)!=SELF||read(p,0x37fe)!=0x19ff0002||read(p,0x295a)!=SELF||
    read(p,Hurt)!=0x19010001||read(p,Hurt+4)!=0x19010001)return false;
 code=p;
 // The callback's result was initialized to zero. Guard takes the original
 // no-hit return path before damage, recoil, debuffs, and interruptions.
 compare(Hurt,0x35b9);
 put(Hurt+24,SELF);put(Hurt+25,J|0x31b1);
 // Speed is the per-frame walk step. Keep the game's own turn, wall,
 // collision and status checks, and leave move-specific dashes untouched.
 compare(Move,Move+26);
 put(Move+24,0x19ff0002);put(Move+25,J|0x37ff);
 put(Move+26,0x19010001);put(Move+27,0x41000000);put(Move+28,0x3fd9999a); // 1.7x
 put(Move+29,0x07000000);put(Move+30,0x0a010001);put(Move+31,J|(Move+24));
 // 0x44 only held an unused copy of GetPadHold in CPlayerPii. Keep a
 // per-player handle to the game's native atk_normal_tyuusin_MAMORU.
 compare(Effect,Effect+34);
 U at=Effect+24;
 auto emit=[&](U x){put(at++,x);};
 emit(0x19000044);emit(0x1b00003b);emit(JF|0x295e); // alive?
 emit(0x19000044);emit(0x1b00004c);emit(0x1f000000); // effFinalizeAll
 emit(IMM);emit(0x0a000044);emit(J|0x295e);emit(J|0x295e);
 emit(0x19000044);emit(0x1b00003b);emit(JF|(Effect+38));emit(J|0x295e);
 emit(SELF);emit(IMM|581);emit(IMM);emit(0x1b00003e);emit(0x0a000044);emit(J|0x295e);
 put(0x31b0,J|Hurt);put(0x37fe,J|Move);put(0x295a,J|Effect);
 return true;
}
inline unsigned update(int player,unsigned buttons,bool active){
 unsigned raw=buttons&8191;
 if(unsigned(player)>3)return raw;
 auto& s=state[player];
 if(!active){
  s=Meter{};s.down=(buttons&Protect)!=0;
  writeFlags(player,false,false);return raw;
 }
 if(s.cooldown>0)--s.cooldown;
 if(s.shield>0)--s.shield;
 const bool pressed=(buttons&Protect)!=0;
 if(pressed&&!s.down&&s.cooldown==0){
  s.cooldown=GuardCycle;s.shield=GuardFrames;
 }
 s.down=pressed;
 // No new attacks during guard. Guard cannot be stacked with sprint.
 if(s.shield)raw&=~(256u|512u);
 const bool moving=(raw&15)!=0;
 s.sprinting=(buttons&Sprint)&&moving&&!s.locked&&!s.shield&&s.energy>0;
 if(s.sprinting){
  if(--s.energy==0)s.locked=true;
  s.recovery=30;s.half=0;
 }else if(s.recovery>0)--s.recovery;
 else if(s.energy<Capacity&&++s.half>=2){
  s.half=0;
  if(++s.energy==Capacity)s.locked=false;
 }
 writeFlags(player,s.shield>0,s.sprinting);
 return raw;
}
}
