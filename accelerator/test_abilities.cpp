#include "abilities.h"
#include <cassert>
#include <vector>
#include <cstdio>
using namespace abilities;
int main(){
 auto f=std::fopen("select.state","rb");assert(f);
 std::vector<unsigned char> snapshot(202107580);
 assert(std::fread(snapshot.data(),1,snapshot.size(),f)==snapshot.size());std::fclose(f);
 std::vector<unsigned char> ram(0x4000000);
 std::memcpy(ram.data(),snapshot.data()+0x40a646f,ram.size());
 assert(!bind(nullptr,ram.size()));
 assert(!bind(ram.data(),0x1800000));
 assert(bind(ram.data(),ram.size()));
 for(int player=0;player<4;player++){
  reset();assert(bind(ram.data(),ram.size()));
  const auto slot=player*6+2;
  auto& s=state[player];
  assert(s.energy==180&&!s.locked&&!s.down);
  for(int i=0;i<60;i++){
   assert(update(player,Protect|Sprint|8|0x300,true)==8);
   assert(s.shield==60-i&&s.cooldown==300-i&&!s.sprinting&&s.energy==180);
   assert(read(code,Hurt+slot)==IMM+player&&read(code,Effect+slot)==IMM+player);
   for(int j=0;j<4;j++)if(j!=player)assert(read(code,Hurt+2+6*j)==IMM+127);
  }
  for(int i=0;i<180;i++){
   assert(update(player,Protect|Sprint|8,true)==8);
   assert(!s.shield&&s.sprinting&&s.energy==179-i);
   assert(read(code,Move+slot)==IMM+player&&read(code,Hurt+slot)==IMM+127);
  }
  assert(s.locked&&s.energy==0);
  for(int i=0;i<389;i++){
   update(player,Protect|Sprint|8,true);assert(s.locked&&!s.sprinting&&!s.shield);
  }
  assert(s.energy==179&&!s.cooldown);
  update(player,Protect|Sprint|8,true);
  assert(!s.locked&&s.energy==180&&!s.sprinting&&!s.shield);
  update(player,Sprint|8,true);assert(s.sprinting&&s.energy==179);
  update(player,Protect,true);assert(s.shield==60);
  for(int i=1;i<299;i++)update(player,0,true);
  update(player,Protect,true);assert(!s.shield&&s.cooldown==1);
  update(player,0,true);update(player,Protect,true);assert(s.shield==60);
  assert(update(player,0x7fff,false)==0x1fff);assert(s.shield==0&&s.energy==180);
 }
 std::puts("4 slots passed. Native PKC branches, cooldown, hold, guard, exhaustion, full recovery and selector reset.");
}
