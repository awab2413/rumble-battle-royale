#pragma once
#include <CoreGraphics/CoreGraphics.h>
#include <CoreText/CoreText.h>
#include <ImageIO/ImageIO.h>
#include <unordered_map>
#include "rules.h"
// Render the new modes directly into the original game's 2x video surface.
// Y increases downwards in this bottom-up BGRA framebuffer.
namespace layout {
using namespace match;
using C=uint32_t;
constexpr C white=0xffffff, gold=0xffdb40,cyan=0x71eeff, steel=0xbccbd5,ink=0x0c1621;
constexpr C tint[]={0xff514b,0x299cff,0xffca21,0x65dc53};
static CGContextRef g;
static CGColorSpaceRef rgb;
static CGImageRef plate,logo,maskImage;
static std::vector<unsigned char> cached;
static CGImageRef image(const char* name){
 auto file=CFURLCreateFromFileSystemRepresentation(nullptr,(const UInt8*)name,strlen(name),false);
 auto src=CGImageSourceCreateWithURL(file,nullptr);CFRelease(file);if(!src)return nullptr;
 auto pic=CGImageSourceCreateImageAtIndex(src,0,nullptr);CFRelease(src);return pic;
}
static void photo(CGImageRef pic,float x,float y,float w,float h){
 if(!pic)return;
 CGContextSaveGState(g);CGContextTranslateCTM(g,x,y+h);CGContextScaleCTM(g,1,-1);
 CGContextDrawImage(g,CGRectMake(0,0,w,h),pic);CGContextRestoreGState(g);
}
static void fill(C c,double alpha=1){
 CGContextSetRGBFillColor(g,((c>>16)&255)/255.,((c>>8)&255)/255.,(c&255)/255.,alpha);
}
static void box(float x,float y,float w,float h,C c,double a=1){
 fill(c,a);CGContextFillRect(g,CGRectMake(x,y,w,h));
}
static void panel(float x,float y,float w,float h,C col,int cut=12,double a=1){
 float r=x+w,b=y+h,d=cut;
 CGPoint v[]={{x+d,y},{r-d,y},{r,y+d},{r,b-d},{r-d,b},{x+d,b},{x,b-d},{x,y+d}};
 fill(col,a);CGContextBeginPath(g);CGContextAddLines(g,v,8);CGContextClosePath(g);CGContextFillPath(g);
}
static void text(string s,float x,float y,int size,C col=white,float max=1000,float align=.5,bool shadow=true){
 static std::unordered_map<int,CTFontRef> fonts;
 if(!fonts[size])fonts[size]=CTFontCreateWithName(CFSTR("AvenirNextCondensed-Heavy"),size,nullptr);
 auto f=fonts[size];
 auto str=CFStringCreateWithCString(nullptr,s.c_str(),kCFStringEncodingUTF8);
 if(!str)return;
 const void *keys[]={kCTFontAttributeName,kCTForegroundColorFromContextAttributeName};
 const void *values[]={f,kCFBooleanTrue};
 auto dict=CFDictionaryCreate(nullptr,keys,values,2,&kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks);
 auto attr=CFAttributedStringCreate(nullptr,str,dict);
 auto line=CTLineCreateWithAttributedString(attr);
 double w=CTLineGetTypographicBounds(line,nullptr,nullptr,nullptr);
 float sx=w>max?max/w:1;
 x=round(x-sx*w*align);y+=round(CTFontGetCapHeight(f)*.5);
 CGContextSaveGState(g);CGContextTranslateCTM(g,x,y);CGContextScaleCTM(g,sx,1);
 CGContextSetTextMatrix(g,CGAffineTransformMakeScale(1,-1));
 if(shadow){fill(0,.94);CGContextSetTextPosition(g,1,2);CTLineDraw(line,g);}
 fill(col);CGContextSetTextPosition(g,0,0);CTLineDraw(line,g);CGContextRestoreGState(g);
 CFRelease(line);CFRelease(attr);CFRelease(dict);CFRelease(str);
}
static void arrow(float x,float y,int dir,C c){
 CGPoint a[]={{x-dir*11,y-19},{x+dir*11,y},{x-dir*11,y+19}};
 fill(c);CGContextBeginPath(g);CGContextAddLines(g,a,3);CGContextFillPath(g);
}
static void bg(){
 box(0,0,1280,960,0x11151a);photo(plate,0,0,1280,960);
}
static void setup(){
 bg();
 CGContextSaveGState(g);
 CGContextTranslateCTM(g,352,335);CGContextScaleCTM(g,1,-1);
 auto region=CGRectMake(0,0,576,280);
 if(maskImage)CGContextClipToMask(g,region,maskImage);
 if(logo)CGContextDrawImage(g,region,logo);
 CGContextRestoreGState(g);
 text("BATTLE ROYALE",640,373,54,white);
 for(int r=0;r<2;r++){
  int y=428+r*112;bool sel=focus==r;
  panel(211,y+6,858,94,0x040911,16);
  panel(211,y,858,94,sel?cyan:steel,16);
  panel(216,y+5,848,84,sel?0x006c94:0x222e3a,13);
  panel(220,y+9,840,76,sel?0x064669:0x111c28,11);
  box(235,y+9,810,2,white,.4);
  text(r?"CPU opponents":"Party size",265,y+47,45,white,366,0);
  arrow(678,y+47,-1,sel?gold:white);arrow(1001,y+47,1,sel?gold:white);
  string v=r?(cpus?to_string(cpus)+(cpus==1?" CPU":" CPUs"):"Friends only"):(to_string(lives)+" Pokémon");
  text(v,841,y+47,43,sel?gold:white,253);
 }
 panel(300,668,680,96,0x070c14,17);panel(300,662,680,96,white,17);
 panel(305,667,670,86,0x9a1614,13);panel(309,671,662,74,0xde3626,11);
 box(324,674,632,4,0xff9271);box(311,710,658,24,0x9a1614,.22);
 text("CHOOSE POKÉMON",640,709,49);
 text(alertTicks?alert:"P1     ↑ ↓   Select      ◀ ▶   Change      J   Confirm",640,809,30,alertTicks?gold:steel,870);
}
static void partyStrip(){
 bool ready=true;
 int players=0;
 for(int i=0;i<4;i++)if(enabled(i)){
  players++;
  const float x=103+268*i;
  bool done=!slots[i].rolling&&lock(i)&&(computer(i)||count[i]==lives);
  if(!done)ready=false;
  panel(x,6,260,71,ink,10,.94);
  panel(x+4,10,58,32,tint[i],6);
  text(label(i),x+33,26,21,white,49);
  string title=slots[i].rolling?"ROLLING…":done?"READY":computer(i)?"CHOOSING":"PICK "+to_string(std::min(count[i]+1,lives))+" / "+to_string(lives);
  text(title,x+158,26,25,done?0x98fc88:gold,181);
  string line;
  for(int j=0;j<count[i];j++){
   if(j)line+="  ›  ";
   line+=name(picks[i][j]);
  }
  text(line.empty()?"Choose Pokémon":line,x+130,58,22,white,238);
 }
 string hint=alertTicks?alert:ready&&players>1?"P1   Enter   Start battle      R   Reroll      K   Undo":"J   Join / Pick      R   Random party      K   Undo";
 panel(204,899,872,52,ink,9,.92);
 text(hint,640,924,28,alertTicks?gold:white,837);
}
static void meters(){
 int n=__builtin_popcount(unsigned(joined));
 float width=std::min(300,1184/n),base=(1280-width*n)*.5;
 for(int i=0;i<4;i++)if(joined&(1<<i)){
  float w=width-8,x=base+4;base+=width;auto &a=abilities::state[i];
  panel(x,871,w,80,0x02060b,10,.88);panel(x+4,875,62,72,tint[i],8);
  text(label(i),x+35,898,26,white,54);
  int left=party::bench[i]+(bots::alive(i)?1:0);
  for(int l=0;l<lives;l++)box(x+35-8*lives+16*l,922,12,12,l<left?white:0x4e4547);
  float start=x+78;
  if(!left){text("OUT",start+90,910,32,steel);continue;}
  if(swapping[i]||!bots::alive(i)){
   text(!bots::alive(i)?"NEXT UP":name(bots::toys[i].ppd),start+(w-90)/2,910,28,gold,w-94);continue;
  }
  text(a.shield?"SHIELD":a.cooldown?"GUARD "+to_string((a.cooldown+59)/60):"GUARD",start,896,21,a.shield?gold:cyan,78,0);
  text(a.locked?"REFILL":"SPRINT",start,927,21,a.locked?0xff8878:white,78,0);
  float bw=w-171;
  box(start+82,889,bw,14,0x44515e);
  box(start+82,920,bw,14,0x44515e);
  box(start+82,889,bw*(a.shield?a.shield/60.f:1-a.cooldown/300.f),14,a.shield?gold:cyan);
  box(start+82,920,bw*a.energy/180.f,14,a.locked?0xff6543:a.sprinting?gold:0x93ec56);
 }
}
static void render(unsigned char* b){
 if(!rgb){rgb=CGColorSpaceCreateDeviceRGB();plate=image("title_back.png");logo=image("logo_fore.png");maskImage=image("logo_mask.png");}
 bool menu=phase==Setup;
 if(!menu&&phase!=Select&&!(phase==Ring&&started&&bots::arena(one,two)))return;
 constexpr size_t bytes=1280*960*4;
 if(menu&&!dirty&&cached.size()==bytes){memcpy(b,cached.data(),bytes);return;}
 g=CGBitmapContextCreate(b,1280,960,8,1280*4,rgb,kCGBitmapByteOrder32Little|kCGImageAlphaNoneSkipFirst);
 if(!g)return;
 if(phase==Setup)setup();
 if(phase==Select&&lives>1)partyStrip();
 if(phase==Select&&lives==1){
  string hint=alertTicks?alert:"J   Join / Choose      R   Random      K   Back      Enter   Start";
  panel(135,7,1010,58,ink,10,.91);
  text(hint,640,36,30,alertTicks?gold:white,972);
 }
 if(phase==Ring)meters();
 CGContextRelease(g);
 if(menu){cached.assign(b,b+bytes);dirty=false;}
}
}
