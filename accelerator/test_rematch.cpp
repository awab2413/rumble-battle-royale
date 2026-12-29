// Exercise the round boundary with the paired selector state, without a core.
#include <cstdio>
#include <cassert>
#include <unistd.h>
static int controller[4];
static void pad(int i,int value){controller[i]=value;}
#include "rules.h"
int main(){
 using namespace match;
 FILE* f=fopen("select.state","rb");assert(f);
 std::vector<unsigned char> a(0x1800000),b(0x4000000);
 auto load=[&](bool rematch){
  assert(fseek(f,0x2066467,SEEK_SET)==0&&fread(a.data(),1,a.size(),f)==a.size());
  assert(fseek(f,0x40a646f,SEEK_SET)==0&&fread(b.data(),1,b.size(),f)==b.size());
  restore(a.data(),b.data(),rematch);
  assert(installed&&party::ng==4&&abilities::code);
 };
 for(int size=1;size<=3;size++){
  guests=2;cpus=2;lives=size;load(false);choose();
  assert(mask==12&&!returning());
  for(int n=1;n<=3;n++){
   phase=Ring;joined=15;
   assert(!returning());
   started=true;
   const bots::Memory mem{one,two};
   const auto id=read(mem.map()+12);
   for(unsigned map:{0x01040702u,0x01040708u,0u,0x01040701u}){
    party::write(id,map);assert(!returning());
   }
   party::write(id,0x01040001);assert(returning());
   slots[2].pending=roster[0];picks[2][0]=roster[1];count[2]=1;
   party::bench[2]=2;abilities::state[2].cooldown=100;bots::brain[2].age=60;
   load(true);
   assert(phase==Select&&!started&&!returning()&&roundIndex==n);
   assert(guests==2&&rejoin==2&&mask==12&&bots::cpu==12&&cpus==2&&lives==size);
   assert(!slots[2].pending&&!picks[2][0]&&!count[2]&&!party::bench[2]);
   assert(!abilities::state[2].cooldown&&!bots::brain[2].age);
   int joining=0;
   for(int frame=0;frame<40;frame++){
    before();
    for(int i=1;i<4;i++)if(controller[i]&256)joining|=1<<i;
   }
   assert(joining==14);
  }
  load(false);assert(phase==Setup&&!mask&&!rejoin&&!roundIndex);
 }
 fclose(f);
 puts("PASS: 9 rematches, 1–3 lives, CPU seats, guest rejoin, arena and loading guards, setup reset.");
}
