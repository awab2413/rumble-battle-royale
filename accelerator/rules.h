#pragma once
#include "party.h"
#include "abilities.h"
#include "bots.h"
#include "names.h"
#include <algorithm>
#include <cmath>
#include <string>
#include <vector>
#include <array>
#include <random>
namespace match {
using party::read;
using party::player;
using std::string;
using std::to_string;
using Toy=uint32_t;
enum Phase {Setup,Select,Entry=3,Ring};
static Phase phase;
static int focus=0,lives=1,cpus=0,mask,joined,guests,frameNo,pulse,delay,alertTicks;
static unsigned input[4],last[4],pressed[4],repeat[4];
static int count[4],wasBench[4],swapping[4];
static unsigned char *one,*two;
static Toy picks[4][3];
static std::vector<Toy> roster;
static std::mt19937 rng{std::random_device{}()};
constexpr unsigned RandomParty=128;
static string alert;
static bool dirty,started;
static unsigned roundIndex,rejoin;
static int cpuLimit(){return 3-__builtin_popcount(unsigned(guests&14));}
static bool computer(int i){return mask&(1<<i);}
static bool enabled(int i){return (read(player(i)+0x10)>>24)==1;}
static Toy lock(int i){return read(player(i)+0x30);}
static unsigned power(Toy t){return read(t+0x64);}
static unsigned species(Toy t){return read(read(t+0x10))>>23;}
static string name(Toy t){unsigned n=species(t);return n<std::size(monNames)?monNames[n]:"?";}
static string move(Toy t,int a){auto m=read(t+0x18+4*a);return m<std::size(moves)?moves[m]:"-";}
static string label(int i){return string(computer(i)?"CPU ":"P")+to_string(i+1);}
// WPSE01_01 multiplayer selector, using the selector snapshot paired with this build.
// These per-controller shared_ptrs are maintained by the Wii game's own list.
constexpr Toy highlightBase=0x80fbd1c4,leadBase=0x801b1980;
static Toy highlighted(int i){
 const Toy p=highlightBase+8*i,t=read(p);
 return party::valid(t)&&read(p+4)==read(t+4)?t:0;
}
static void setLead(int i,Toy t){
 party::write(leadBase+8*i,t);party::write(leadBase+8*i+4,t?read(t+4):0);
}
// When the last choice is accepted, let the original selector's shared_ptr
// assignment acquire the lead from the box instead. This also makes the Wii
// preview and the first fighter agree. The helper never owns a reference.
static bool installSelector(){
 constexpr Toy site=0x80097e8c,cave=0x801b1920;
 if(read(site)!=0x38810028||read(site+4)!=0x4bff17f1||read(site+16)!=0x48060665||
    read(cave-4)!=0x4e800020||read(cave)!=0xc0030b94||read(leadBase+28)!=0x901b0058||
    highlighted(0)!=read(player(0)+0x58))return false;
 auto jump=[](Toy from,Toy to){return 0x48000000u|((to-from)&0x03fffffcu);};
 const Toy code[]={
  0x80be0008, // lwz r5,8(r30)           controller slot
  0x54a51838, // slwi r5,r5,3
  0x3ca5801b, // addis r5,r5,0x801b
  0x38851980, // addi r4,r5,0x1980
  0x80a40000, // lwz r5,0(r4)
  0x2c050000, // cmpwi r5,0
  0x40820008, // bne assign
  0x38810028, // addi r4,r1,0x28       original selection
  jump(cave+32,site+4)
 };
 for(int i=0;i<4;i++)setLead(i,0);
 for(unsigned i=0;i<std::size(code);i++)party::write(cave+4*i,code[i]);
 party::write(site,jump(site,cave));
 return true;
}
static bool installed;
struct Slot {
 Toy pending=0;
 int wait=0,advance=0,skips=0;
 int rolling=0,aimed=0;
 bool joined=false;
};
static Slot slots[4];

static void status(){
 if(getenv("RUMBLE_STATUS"))dprintf(3,"%d %d %d %d\n",int(phase),mask,lives,cpus);
 dirty=true;
}
static void warn(string msg){alert=msg;alertTicks=130;dirty=true;}
// The arena exits through a loading map (0) before returning to the
// Terminal (1). A paused arena, KO or countdown is not a round boundary.
static bool returning(){
 return phase==Ring && started && bots::Memory{one,two}.mapID()==1;
}
static void restore(unsigned char* a,unsigned char*b,bool rematch=false){
 // The native selector reallocates its highlight table on EndStage.
 // Reload the paired selector state, retaining seats and match options.
 rejoin=rematch?(joined&guests&14):0;
 roundIndex=rematch?roundIndex+1:0;
 const int previousMask=mask;
 one=a;two=b;
 party::init(a,b);abilities::reset();abilities::bind(a,25165824);bool ok=abilities::bind(b,67108864);
 fprintf(stderr,"Match data: abilities %d, party %d\n",ok,party::ng);
 installed=installSelector();fprintf(stderr,"Party selector %s\n",installed?"active":"unavailable");
 phase=Setup;joined=mask=frameNo=pulse=delay=alertTicks=0;started=false;focus=0;
 cpus=std::min(cpus,cpuLimit());
 for(int i=0;i<4;i++){
  slots[i]={};count[i]=swapping[i]=wasBench[i]=0;input[i]=last[i]=repeat[i]=0;
  for(auto &v:picks[i])v=0;
 }
 bots::reset(0);
 roster.clear();
 auto head=read(read(0x804b9000)+0x3c)+12;
 for(auto node=read(head);node&&node!=head&&roster.size()<2000;node=read(node)){
  Toy t=read(node+8);
  if(party::valid(t)&&power(t))roster.push_back(t);
 }
 // Shuffle our private copy once per selector load, including rematches.
 // The engine lives outside the Wii snapshot so restores never rewind it.
 std::shuffle(roster.begin(),roster.end(),rng);
 fprintf(stderr,"Box: %zu toys\n",roster.size());
 if(rematch){
  mask=previousMask;
  bots::reset(mask);
  phase=Select;delay=10;
  fprintf(stderr,"Rematch %u CPU %x returning guests %x\n",roundIndex+1,mask,rejoin);
 }
 status();
}
static void configure(int row,int dir){
 if(phase!=Setup)return;
 focus=row;
 if(row==0)lives=1+(lives-1+dir+3)%3;
 if(row==1)cpus=(cpus+dir+cpuLimit()+1)%(cpuLimit()+1);
 status();
}
static void choose(){
 if(phase!=Setup)return;
 if(((lives>1||cpus)&&(!installed||roster.size()<12))||(lives>1&&party::ng!=4)){warn("Party data unavailable");return;}
 int todo=cpus;mask=0;
 for(int i=3;i>0&&todo;i--)if(!(guests&(1<<i))){mask|=1<<i;todo--;}
 bots::reset(mask);phase=Select;frameNo=0;delay=10;alertTicks=0;status();
}
static bool usedSpecies(Toy t){
 for(int i=0;i<4;i++)for(int j=0;j<count[i];j++)if(species(picks[i][j])==species(t))return true;
 return false;
}
static bool taken(Toy t){
 for(int i=0;i<4;i++)for(int j=0;j<count[i];j++)if(picks[i][j]==t)return true;
 return false;
}
static void begin(){
 for(int i=0;i<4;i++){
  party::set(i,picks[i][1],picks[i][2]);wasBench[i]=party::bench[i];
 }
 phase=Entry;frameNo=0;pulse=6;status();fprintf(stderr,"Entry players %x CPU %x party size %d\n",joined,mask,lives);
}
static bool busy(Toy t){
 if(taken(t))return true;
 for(int i=0;i<4;i++)if(slots[i].pending==t||lock(i)==t)return true;
 return false;
}
// The first free entry in a random permutation is uniform across available
// toys. Keep the existing preference for distinct species on the bench.
static Toy drawCpu(bool reserve){
 Toy fallback=0;
 for(Toy t:roster){
  if(busy(t))continue;
  if(!reserve||!usedSpecies(t))return t;
  if(!fallback)fallback=t;
 }
 return fallback;
}
static bool fillComputers(){
 for(int i=1;i<4;i++)if(computer(i)){
  while(count[i]<lives){
   Toy t=drawCpu(true);
   if(!t)return false;
   picks[i][count[i]++]=t;
  }
 }
 return true;
}
static void pop(int i){
 if(count[i])picks[i][--count[i]]=0;
 slots[i].advance=0;alertTicks=0;
}
// Multiplayer list objects are allocated in join order. Match the owner
// and the current row before moving a cursor in the paired WPSE01 build.
// Only write the two integer indices. The last D-pad step lets the game's
// own selector update the card, highlight and shared toy references.
static int aimSelector(int i,Toy target){
 const Toy current=highlighted(i);
 if(!current||!target)return 0;
 if(current==target)return bots::Move2;
 for(Toy obj=0x80000000;obj<=0x817ffe80;obj+=4){
  if(read(obj)!=0x8039e2a8||read(obj+4)!=obj||read(obj+0x140)!=6||
     read(obj+0x14c)!=roster.size()||read(obj+0x160)!=6)continue;
  const Toy rows=read(obj+0x148),index=read(obj+0x154);
  if(index>=roster.size()||read(read(rows)+16)!=unsigned(i)||
     read(read(rows+index*8)+8)!=current)continue;
  for(unsigned j=0;j<roster.size();j++){
   const Toy row=read(rows+j*8);
   if(read(row+8)!=target||read(row+16)!=unsigned(i))continue;
   const unsigned adjacent=j?j-1:1;
   party::write(obj+0x154,adjacent);
   party::write(obj+0x158,adjacent-adjacent%6);
   return j?bots::Down:bots::Up;
  }
 }
 return 0;
}
// A roll belongs to one controller. Reserve all its toys immediately, then
// let the native menu confirm the lead. K still undoes one choice at a time.
static bool dealParty(int i){
 std::vector<Toy> available;
 available.reserve(roster.size());
 for(Toy t:roster)if(!busy(t))available.push_back(t);
 if(available.size()<size_t(lives))return false;
 std::shuffle(available.begin(),available.end(),rng);
 for(Toy t:available){
  bool duplicate=false;
  for(int j=0;j<count[i];j++)if(species(picks[i][j])==species(t))duplicate=true;
  if(!duplicate)picks[i][count[i]++]=t;
  if(count[i]==lives)return true;
 }
 return false;
}
static void rollParty(int i,int& padOut){
 auto& s=slots[i];
 padOut=0;
 const Toy held=lock(i);
 if(s.aimed&&held&&held==picks[i][0]){
  s.rolling=s.aimed=0;alertTicks=0;return;
 }
 const int elapsed=180-s.rolling;
 if(!--s.rolling){
  if(!held){while(count[i])pop(i);setLead(i,0);}
  s.aimed=0;warn(label(i)+"  •  Press R to try again");return;
 }
 // Join an empty seat or cancel a ready lineup before making a new draw.
 if(!enabled(i)||held){
  if(elapsed%30<4)padOut=enabled(i)?bots::Move1:bots::Move2;
  return;
 }
 s.joined=true;
 if(!s.aimed){
  if(!highlighted(i)||elapsed<5)return;
  while(count[i])pop(i);
  s.pending=0;s.advance=0;setLead(i,0);
  if(!dealParty(i)){
   while(count[i])pop(i);
   s.rolling=0;warn("Not enough available Pokémon");return;
  }
  s.aimed=1;
 }
 // Allow join and cancel animations to settle. Retry a missed D-pad pulse
 // with the same reserved lead, without choosing a different party.
 int frame=(s.aimed++-1)%32;
 Toy lead=picks[i][0];
 if(!frame&&highlighted(i)!=lead)padOut=aimSelector(i,lead);
 if(frame>=6&&frame<10&&highlighted(i)==lead)padOut=bots::Move2;
}
static void chooseToys(int* out){
 // Reconcile native confirmations and cancellations before accepting a pick
 // from any player. J for a guest who hasn't joined is handled by the game.
 for(int i=0;i<4;i++){
  Slot& s=slots[i];
  if(s.rolling){rollParty(i,out[i]);continue;}
  if(!enabled(i)){
   if(s.joined){while(count[i])pop(i);s={};setLead(i,0);}
   continue;
  }
  s.joined=true;
  const Toy held=lock(i);
  if(computer(i)){
   if(held&&party::valid(held)){
    picks[i][0]=held;count[i]=1;s.pending=0;
   }else if(s.pending&&--s.wait<=0){
    s.pending=0;
   }
   continue;
  }
  if(held){
   if(s.pending){
    if(held==(lives==1?s.pending:picks[i][0])){picks[i][count[i]++]=s.pending;alertTicks=0;}
    else warn(label(i)+"  •  Press K and choose again");
    s.pending=0;
   }
   out[i]&=512;
   continue;
  }
  if(s.pending){
   out[i]=0;
   if(--s.wait<=0){s.pending=0;setLead(i,0);warn(label(i)+"  •  Choose an available toy");}
   continue;
  }
  if(count[i]==lives){pop(i);setLead(i,0);}
  const unsigned b=pressed[i];
  out[i]&=~256;
  if(count[i]||(input[i]&512&&!(b&512)))out[i]&=~512;
  if((b&512)&&count[i]){pop(i);out[i]=0;continue;}
  if(input[i]&15)s.advance=0;
  if(s.advance>0){
   --s.advance;
   if(s.advance>=4)out[i]=1;
   if(!s.advance&&s.skips<12&&busy(highlighted(i))){s.advance=8;++s.skips;}
   continue;
  }
  if(!(b&256)||b&512)continue;
  Toy t=highlighted(i);
  if(!t){warn(label(i)+"  •  Wait for the list to open");continue;}
  if(busy(t)){warn(label(i)+"  •  That toy is already picked");continue;}
  if(count[i]<lives-1){
   picks[i][count[i]++]=t;alertTicks=0;out[i]=0;
   if(!(input[i]&15)){s.advance=8;s.skips=0;}
  }else{
   s.pending=t;s.wait=40;
   setLead(i,picks[i][0]);
   out[i]=256;
  }
 }
 // Reserve human picks first, then move each CPU to its drawn row.
 // Only confirm once the native menu shows the requested Pokémon.
 for(int i=1;i<4;i++)if(computer(i)&&enabled(i)&&!lock(i)){
  auto& s=slots[i];
  if(s.pending){
   out[i]=(s.wait<=14&&s.wait>=10&&highlighted(i)==s.pending)?bots::Move2:0;
  }else if(out[i]&bots::Move2){
   Toy t=drawCpu(false);
   out[i]=aimSelector(i,t);
   if(out[i]){s.pending=t;s.wait=18;}
  }
 }
}
static void confirmParties(){
 int group=0;
 for(int i=0;i<4;i++){
  if(slots[i].rolling){warn(label(i)+"  •  Choosing a random party");return;}
  if(!enabled(i)){
   if(computer(i)){warn("Waiting for CPU");return;}
   continue;
  }
  const Toy t=lock(i);
  if(!party::valid(t)){warn(label(i)+" needs to finish choosing");return;}
  if(lives==1){picks[i][0]=t;count[i]=1;}
  else if(!computer(i)&&(count[i]!=lives||t!=picks[i][0])){
   warn(label(i)+"  •  Choose the rest of your party");return;
  }
  group|=1<<i;
 }
 if(__builtin_popcount((unsigned)group)<2){warn("Invite a friend or add a CPU in Battle setup");return;}
 joined=group;
 if(!fillComputers()){warn("Not enough available Pokémon");return;}
 begin();
}
static void before(){
 frameNo++;
 if(alertTicks&&!--alertTicks)dirty=true;
 int out[4]={};
 for(int i=0;i<4;i++){
  pressed[i]=input[i]&~last[i];
  if(!(input[i]&15)||(input[i]&15)!=(last[i]&15))repeat[i]=0;
  else if(++repeat[i]>=18&&repeat[i]%4==0)pressed[i]|=input[i]&15;
  last[i]=input[i];
 }
 if(phase==Setup){
  int b=pressed[0];
  if(cpus>cpuLimit()){cpus=cpuLimit();status();}
  if(b&3){focus^=1;dirty=true;}
  if(b&12)configure(focus,(b&4)?1:-1);
  if(b&272)choose();
 }else if(phase==Select){
  for(int i=0;i<4;i++)if(!computer(i)&&(pressed[i]&RandomParty)&&!slots[i].rolling){
   slots[i].rolling=180;slots[i].aimed=0;
   rejoin&=~(1u<<i);
  }
  if(delay)--delay;
  if(!delay){
   for(int i=0;i<4;i++)out[i]=input[i]&~16;
   // Rejoin returning players with a short 2 press. Stop on the first
   // enabled frame, so the guest still makes their own first choice.
   rejoin&=guests;
   for(int i=1;i<4;i++)if(rejoin&(1u<<i)){
    if(enabled(i)||frameNo>100)rejoin&=~(1u<<i);
    else out[i]=(frameNo-10)%40<5?256:0;
   }
   bots::step(one,two,true,out);
   chooseToys(out);
   if((pressed[0]&16)&&!(input[0]&768))confirmParties();
  }
 }else if(phase==Entry){
  if(pulse>0&&frameNo>=24){out[0]=16;--pulse;}
  if(bots::arena(one,two)){phase=Ring;frameNo=0;status();}
  else if(frameNo>245&&lock(0)){phase=Select;delay=0;warn("Press Enter to confirm your choices");status();}
 }else{
  bool active=bots::battle(one,two);
  if(active)started=true;
  for(int i=0;i<4;i++)out[i]=input[i];
  bots::step(one,two,false,out);
  party::step(active);
  for(int i=0;i<4;i++){
   if(swapping[i])swapping[i]--;
   if(wasBench[i]!=party::bench[i]){swapping[i]=95;wasBench[i]=party::bench[i];}
   unsigned raw=out[i];
   if(raw&2048)raw|=8192;
   if(raw&1024)raw|=16384;
   if(active)raw&=~(1024|2048);
   out[i]=active?abilities::update(i,raw,bots::alive(i)):raw;
  }
 }
 for(int i=0;i<4;i++)pad(i,out[i]&8191&~RandomParty);
}
}
