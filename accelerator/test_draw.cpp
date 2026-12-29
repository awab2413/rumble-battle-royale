// Check full-roster eligibility and party collisions against the paired save.
#include <cassert>
#include <cstdio>
#include <unistd.h>
#include <set>
static void pad(int,int){}
#include "rules.h"
int main(){
 using namespace match;
 auto f=fopen("select.state","rb");assert(f);
 std::vector<unsigned char> a(0x1800000),b(0x4000000);
 assert(fseek(f,0x2066467,SEEK_SET)==0&&fread(a.data(),1,a.size(),f)==a.size());
 assert(fseek(f,0x40a646f,SEEK_SET)==0&&fread(b.data(),1,b.size(),f)==b.size());fclose(f);
 restore(a.data(),b.data());
 assert(installed&&roster.size()>=12);
 std::set<Toy> unique(roster.begin(),roster.end());
 assert(unique.size()==roster.size());
 for(size_t i=0;i<roster.size();i++){
  std::swap(roster.front(),roster[i]);
  assert(drawCpu(false)==roster.front()&&drawCpu(true)==roster.front());
  std::swap(roster.front(),roster[i]);
 }
 for(lives=1;lives<=3;++lives){
  mask=14;
  // Reserve a human pick, then have all three controllers choose together.
  slots[0].pending=roster[0];
  for(int i=1;i<=3;++i){
   slots[i].pending=drawCpu(false);
   assert(slots[i].pending==roster[i]);
  }
  for(int i=0;i<4;i++){
   picks[i][0]=slots[i].pending;slots[i].pending=0;count[i]=1;
  }
  while(count[0]<lives){
   picks[0][count[0]]=roster[3+count[0]];++count[0];
  }
  assert(fillComputers());
  std::set<Toy> chosen;
  for(int i=0;i<4;i++){
   assert(count[i]==lives);
   for(int j=0;j<count[i];j++)assert(chosen.insert(picks[i][j]).second);
   count[i]=0;
  }
 }
 for(lives=1;lives<=3;++lives){
  mask=0;
  for(int round=0;round<50;round++){
   for(int i=0;i<4;i++){
    while(count[i])pop(i);
    assert(dealParty(i)&&count[i]==lives);
   }
   std::set<Toy> group;
   for(int i=0;i<4;i++){
    std::set<unsigned> speciesInParty;
    for(int j=0;j<lives;j++){
     assert(group.insert(picks[i][j]).second);
     assert(speciesInParty.insert(species(picks[i][j])).second);
    }
   }
  }
 }
 printf("PASS: %zu eligible starters and reserves, human priority, pending picks, distinct teams (1-3 lives).\n",roster.size());
}
