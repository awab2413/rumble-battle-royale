#pragma once
// WPSE01_01. Read player positions and active toys, write only controller masks.
// Calls are made between retro_run() invocations on the emulation thread.
#include <cstdint>
#include <cstring>
#include <cmath>
namespace bots {
using U=uint32_t;
struct Memory {
 const unsigned char *a,*b;
 U word(U p) const {
  const unsigned char *base=nullptr;
  if(p>=0x80000000u && p<=0x817ffffcu)base=a;
  if(p>=0x90000000u && p<=0x93fffffcu)base=b;
  if(!base || p%4)return 0;
  U v;
  std::memcpy(&v,base+(p&0xfffffff),4);
  return __builtin_bswap32(v);
 }
 float scalar(U p) const {
  U v=word(p); float out;
  std::memcpy(&out,&v,4);
  return out;
 }
 U session() const {return word(0x804b9000u);}
 U player(int i) const {return unsigned(i)<4 ? word(session()+0x44+8*i):0;}
 U map() const {return word(word(session()+0xc4c)+0x20);}
 U mapID() const {return word(word(map()+0x0c))&0xffff;}
 bool arena() const {
  const U n=mapID();
  return n>=0x702 && n<=0x708 && !(n&1);
 }
 bool playing()const{return arena() && !(word(map()+0x18)>>24);}
};
struct Toy {
 U player=0, actor=0, ppd=0, hp=0, lock=0;
 float x=0,z=0;
 bool enabled=false;
 void read(const Memory &mem,int i){
  *this=Toy{};
  player=mem.player(i);
  if(mem.word(player)!=0x803a9320)return;
  enabled=(mem.word(player+0x10)>>24)!=0;
  if(!enabled)return;
  lock=mem.word(player+0x30);
  actor=mem.word(player+0x60);
  if(mem.word(actor)!=0x803a9448 || mem.word(actor+0x14)==0)return;
  ppd=mem.word(actor+0xfc);
  x=mem.scalar(actor+0x30); z=mem.scalar(actor+0x38);
  if(ppd && std::fabs(x)<100 && std::fabs(z)<100){
   U h=mem.word(ppd+0x6c);
   if(h>0 && h<=mem.word(ppd+0x54) && h<100000)hp=h;
  }
 }
};
inline Toy toys[4];
inline bool alive(int i){return unsigned(i)<4 && toys[i].hp!=0;}
inline bool locked(int i){return unsigned(i)<4 && toys[i].lock!=0;}
inline bool arena(const unsigned char* a,const unsigned char* b){return Memory{a,b}.arena();}
inline bool battle(const unsigned char* a,const unsigned char* b){return Memory{a,b}.playing();}
inline U cpu=0;
enum {Down=1,Up=2,Right=4,Left=8,Move2=256,Move1=512,Guard=8192,Dash=16384};
struct Brain {
 int join=0, choose=0, target=-1, commitment=0;
 int age=0, attack=0, lastMove=0, aim=0, guard=0, strafe=0, lastAttack=0;
 U health=0, seed=1;
 U random(){seed^=seed<<13;seed^=seed>>17;seed^=seed<<5;return seed;}
 int pick(int i){
  // Pulse once per attempt. The selector manages aiming and confirmation.
  if(locked(i)){choose=0;return 0;}
  if(!toys[i].enabled){
   choose=0;
   int t=++join-6-i*4;
   return t>=0 && t%40<5 ? Move2:0;
  }
  const int t=++choose-18;
  return t>=0 && t%30==0 ? Move2:0;
 }
 static int direction(float dx,float dz){
  const float x=std::fabs(dx),z=std::fabs(dz);
  if(x+z<0.025f)return 0;
  int mask=0;
  if(x>z*0.41421356f)mask|=dx>0?Right:Left;
  if(z>x*0.41421356f)mask|=dz>0?Down:Up;
  return mask;
 }
 int fight(int i,const Memory &mem){
  const Toy &me=toys[i];
  if(!me.hp){target=-1;health=0;return 0;}
  const bool hurt=me.hp<health;
  health=me.hp;
  // Short reaction time, then periodically reconsider the nearest opponent.
  if(++age<13+i*4)return 0;
  if(!alive(target)||--commitment<=0){
   float best=1e6f;int closest=-1;
   for(int j=0;j<4;j++)if(j!=i && alive(j)){
    float dx=toys[j].x-me.x,dz=toys[j].z-me.z;
    float score=(dx*dx+dz*dz)*(j==target?0.72f:1.0f);
    if(score<best){best=score;closest=j;}
   }
   target=closest;commitment=18+int(random()%24);
  }
  if(target<0)return 0;
  float dx=toys[target].x-me.x,dz=toys[target].z-me.z;
  const float d=std::sqrt(dx*dx+dz*dz);
  if(attack>0)--attack;
  if(guard>0)--guard;
  if(guard==0 && ((hurt && random()%4!=0)||(d<1.8f && age%54==0 && random()%5==0))){
   guard=340+int(random()%140);
   return Guard;
  }
  if(lastMove>0){--lastMove;return aim|lastAttack;}
  if(strafe>0 && d<2.3f){
   --strafe;
   return (i&1)?direction(-dz,dx):direction(dz,-dx);
  }
  aim=direction(dx,dz);
  if(attack<=0 && d<((age%101<50)?2.1f:1.32f)){
   // One short press each time. Some toys have no second move.
   bool second=mem.word(me.ppd+0x1c)!=0;
   if(!second || (random()%5==0))lastAttack=Move2;
   else lastAttack=lastAttack==Move2?Move1:Move2;
   lastMove=8;attack=35+int(random()%23);
   strafe=(random()%4==0)?15:0;
   return aim|lastAttack;
  }
  if(d>4.1f)return aim|Dash;
  return d>0.62f?aim:0;
 }
};
inline Brain brain[4];
inline void reset(unsigned cpuMask){
 cpu=cpuMask&14u;
 for(int i=0;i<4;i++){
  brain[i]=Brain{};brain[i].seed=0x9e3779b9u*(1+i);
  toys[i]=Toy{};
 }
}
inline void step(unsigned char* a,unsigned char* b,bool selecting,int* out){
 Memory mem{a,b};
 for(int i=0;i<4;i++)toys[i].read(mem,i);
 const bool active=mem.playing();
 for(int i=1;i<4;i++)if(cpu&(1u<<i)){
  out[i]=active?brain[i].fight(i,mem):selecting&&!mem.arena()?brain[i].pick(i):0;
 }
}
}
