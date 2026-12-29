#include "libretro.h"
#include <OpenGL/OpenGL.h>
#include <OpenGL/gl3.h>
#include <dlfcn.h>
#include <cstdio>
#include <cstdlib>
#include <cstdarg>
#include <cstring>
#include <chrono>
#include <vector>
#include <unistd.h>
#include <string>
#if __has_include("mod.h")
#include "mod.h"
#else
void patch(unsigned char*,size_t,int){}
int tick(){return -1;}
void pad(int,int){}
#endif
using namespace std::chrono;
static retro_hw_render_callback hw;
static retro_memory_descriptor ram[2];
static int regions,frame,callbacks;
static GLuint fb,tex;
static std::string save,sys;
static void logfun(retro_log_level level,const char *fmt,...){if(level<3)return;va_list v;va_start(v,fmt);vfprintf(stderr,fmt,v);va_end(v);}
bool environment(unsigned cmd,void *data){
 switch(cmd){
 case RETRO_ENVIRONMENT_SET_MEMORY_MAPS:{auto&m=*(retro_memory_map*)data;regions=m.num_descriptors>2?2:m.num_descriptors; for(int i=0;i<regions;i++){ram[i]=m.descriptors[i];fprintf(stderr,"MEM %p %zu\n",ram[i].ptr,ram[i].len);}return true;}
 case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:return true;
 case RETRO_ENVIRONMENT_GET_CAN_DUPE:
 case RETRO_ENVIRONMENT_GET_JIT_CAPABLE: *(bool*)data=true;return true;
 case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((retro_log_callback*)data)->log=logfun;return true;
 case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char**)data=save.c_str();return true;
 case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
 case RETRO_ENVIRONMENT_GET_CORE_ASSETS_DIRECTORY: *(const char**)data=sys.c_str();return true;
 case RETRO_ENVIRONMENT_GET_VARIABLE:{auto*v=(retro_variable*)data;
 if(!strcmp(v->key,"dolphin_osd_enabled")){v->value="disabled";return true;}
 if(!strcmp(v->key,"dolphin_crop_overscan")){v->value="enabled";return true;}
 if(!strcmp(v->key,"dolphin_efb_scale")){v->value=getenv("SCALE")?: "2";return true;}
 v->value=nullptr;return false;}
 case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION: *(unsigned*)data=2;return true;
 case RETRO_ENVIRONMENT_GET_PREFERRED_HW_RENDER:*(retro_hw_context_type*)data=RETRO_HW_CONTEXT_OPENGL_CORE;return true;
 case RETRO_ENVIRONMENT_SET_HW_RENDER:{auto&h=*(retro_hw_render_callback*)data;fprintf(stderr,"set hw %d\n",h.context_type);if(h.context_type!=RETRO_HW_CONTEXT_OPENGL_CORE)return false;
 h.get_current_framebuffer=[]()->uintptr_t{return fb;};h.get_proc_address=[](const char*sym){return (retro_proc_address_t)dlsym(RTLD_DEFAULT,sym);};hw=h;return true;}
 default:return false;
 }}
#include "display.h"
#include <turbojpeg.h>
#include <fcntl.h>
#include <thread>
#include <condition_variable>
#include <mutex>

constexpr unsigned Width=1280,Height=960;
static std::mutex queueMutex;
static std::condition_variable avail;
static std::vector<unsigned char> front,back;
static bool pending=false,streaming=false;
static int streamFD=-1;
static std::atomic<int> compressed{0};
static std::atomic<int> unique{0};
static void write_all(const unsigned char*data,size_t remaining){
 while(remaining){
  ssize_t result=write(streamFD,data,remaining);
  if(result<0 && errno==EINTR)continue;
  if(result<=0)_exit(0);
  data+=result;remaining-=result;
 }
}
static void encoder(){
 tjhandle handle=tjInitCompress();
 unsigned char*jpeg=nullptr;
 unsigned long length=0;
 std::vector<unsigned char> image;
 image.resize(Width*Height*4);
 for(;;){
  {
   std::unique_lock<std::mutex> lk(queueMutex);
   avail.wait(lk,[]{return pending;});
   image.swap(front);pending=false;
  }
  if(tjCompress2(handle,image.data(),Width,0,Height,TJPF_BGRX,&jpeg,&length,TJSAMP_444,92,TJFLAG_BOTTOMUP|TJFLAG_FASTDCT)<0){
   fprintf(stderr,"JPEG encode failed: %s\n",tjGetErrorStr2(handle));_exit(3);
  }
  uint32_t size=length;
  write_all((unsigned char*)&size,4);
  write_all(jpeg,length);
  compressed++;
 }
}
static void video(const void*p,unsigned w,unsigned h,size_t pitch){
 if(p!=RETRO_HW_FRAME_BUFFER_VALID||!streaming)return;
 if(w!=Width||h!=Height){fprintf(stderr,"Unexpected video geometry %ux%u\n",w,h);_exit(4);}
 callbacks++;
 static GLuint pbo[3];
 static GLsync sync[3]={};
 static unsigned submitted=0;
 GLint old,pb;
 glGetIntegerv(GL_READ_FRAMEBUFFER_BINDING,&old);
 glGetIntegerv(GL_PIXEL_PACK_BUFFER_BINDING,&pb);
 glBindFramebuffer(GL_READ_FRAMEBUFFER,fb);
 if(!pbo[0]){
  glGenBuffers(3,pbo);
  for(auto b:pbo){
   glBindBuffer(GL_PIXEL_PACK_BUFFER,b);
   glBufferData(GL_PIXEL_PACK_BUFFER,back.size(),nullptr,GL_STREAM_READ);
  }
 }
 int dst=submitted%3,src=(submitted+1)%3;
 glBindBuffer(GL_PIXEL_PACK_BUFFER,pbo[dst]);
 glReadPixels(0,0,w,h,GL_BGRA,GL_UNSIGNED_INT_8_8_8_8_REV,nullptr);
 sync[dst]=glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE,0);
 glFlush();
 glBindFramebuffer(GL_READ_FRAMEBUFFER,old);
 submitted++;
 if(sync[src]){
  glBindBuffer(GL_PIXEL_PACK_BUFFER,pbo[src]);
  glGetBufferSubData(GL_PIXEL_PACK_BUFFER,0,back.size(),back.data());
  glDeleteSync(sync[src]);sync[src]=0;
  if(submitted>5){
   layout::render(back.data());
   std::unique_lock<std::mutex> lk(queueMutex);
   front.swap(back);pending=true;
   lk.unlock();avail.notify_one();
  }
 }
 glBindBuffer(GL_PIXEL_PACK_BUFFER,pb);

}
static bool paused=false,reset=false;
static void commands(){
 static std::string line;
 char data[1024];
 for(;;){
  int count=read(0,data,sizeof data);
  if(count<0&&(errno==EAGAIN||errno==EWOULDBLOCK))return;
  if(count<0&&errno==EINTR)continue;
  if(count<=0)_exit(0);
  for(int i=0;i<count;i++){
   if(data[i]!='\n'){if(line.size()<64)line+=data[i];continue;}
   int player,value;
   if(line=="quit")_exit(0);
   else if(line=="reset")reset=true;
   else if(sscanf(line.c_str(),"seats %d",&value)==1)match::guests=value&14;
   else if(sscanf(line.c_str(),"option %d %d",&player,&value)==2&&unsigned(player)<2&&(value==1||value==-1))match::configure(player,value);
   else if(line=="choose")match::choose();
   else if(line=="pause")paused=true;
   else if(line=="resume")paused=false;
   else if(sscanf(line.c_str(),"%d %d",&player,&value)==2&&value>=0&&value<=65535){if(unsigned(player)<4)match::input[player]=value;}
   line.clear();
  }
 }
}
int main(int argc,char**argv){
 streamFD=dup(1);dup2(2,1);
 char cwd[4096];getcwd(cwd,sizeof cwd);save=std::string(cwd)+"/save";sys=std::string(cwd)+"/system";
 CGLContextObj context;CGLPixelFormatObj format;GLint count;
 CGLPixelFormatAttribute attr[]={kCGLPFAOpenGLProfile,(CGLPixelFormatAttribute)0x4100,kCGLPFAAccelerated,(CGLPixelFormatAttribute)0};
 if(CGLChoosePixelFormat(attr,&format,&count)||!count||CGLCreateContext(format,NULL,&context)||CGLSetCurrentContext(context))return 1;
 fprintf(stderr,"GL %s %s\n",glGetString(GL_RENDERER),glGetString(GL_VERSION));
 glGenFramebuffers(1,&fb);glBindFramebuffer(GL_FRAMEBUFFER,fb);glGenTextures(1,&tex);glBindTexture(GL_TEXTURE_2D,tex);
 glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA8,Width,Height,0,GL_RGBA,GL_UNSIGNED_BYTE,NULL);
 glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_LINEAR);
 glFramebufferTexture2D(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,tex,0);
 glBindFramebuffer(GL_FRAMEBUFFER,0);
 retro_set_environment(environment);
 retro_set_video_refresh(video);
 retro_set_audio_sample([](int16_t,int16_t){});
 retro_set_audio_sample_batch([](const int16_t*,size_t n){return n;});
 retro_set_input_poll([](){});
 retro_set_input_state([](unsigned,unsigned,unsigned,unsigned)->int16_t{return 0;});
 retro_init();
 retro_game_info game{argv[1]};
 if(!retro_load_game(&game)||!hw.context_reset){fprintf(stderr,"Failed to load\n");return 2;}
 hw.context_reset();fprintf(stderr,"reset\n");
 bool prepare=argc==3&&!strcmp(argv[2],"--prepare");
 for(frame=1;frame<=(prepare?720:55);frame++){
  retro_run();
  for(int i=0;i<regions;i++)patch((unsigned char*)ram[i].ptr,ram[i].len,frame);
  pad(0,frame>160&&frame<612&&frame%60<12?256:0);
 }
 if(!rumble::slot || (prepare&&!rumble::pkc)){
  fprintf(stderr,"Controller or PvP script not found. Check game version.\n");_exit(3);
 }
 if(prepare){
  size_t len=retro_serialize_size();
  std::vector<unsigned char> state(len);
  if(!len||!retro_serialize(state.data(),len))_exit(4);
  auto f=fopen("select.state.tmp","wb");
  if(!f||fwrite(state.data(),1,len,f)!=len||fclose(f)||rename("select.state.tmp","select.state"))_exit(5);
  fprintf(stderr,"saved %zu bytes\n",len);_exit(0);
 }
 auto f=fopen("select.state","rb");
 if(!f){fprintf(stderr,"Missing select.state\n");_exit(6);}
 fseek(f,0,SEEK_END);long len=ftell(f);rewind(f);
 if(len<=0||len>300*1024*1024)_exit(7);
 std::vector<unsigned char> state(len);
 if(fread(state.data(),1,len,f)!=len)_exit(8);
 fclose(f);
 fcntl(0,F_SETFL,fcntl(0,F_GETFL,0)|O_NONBLOCK);
 back.resize(Width*Height*4);front.resize(back.size());
 std::thread(encoder).detach();
 reset=true;
 auto last=steady_clock::now(),next=last;
 int iterations=0;
 for(;;){
  commands();
  if(paused){usleep(10000);last=next=steady_clock::now();iterations=0;continue;}
  const bool rematch=!reset&&match::returning();
  if(reset||rematch){
   streaming=false;
   if(!retro_unserialize(state.data(),state.size())){fprintf(stderr,"Failed to load state.\n");_exit(9);}
   for(int i=0;i<4;i++)pad(i,0);
   match::restore((unsigned char*)ram[0].ptr,(unsigned char*)ram[1].ptr,rematch);
   streaming=true;
   reset=false;
   fprintf(stderr,"Selector loaded\n");
   last=next=steady_clock::now();iterations=callbacks=compressed=unique=0;
  }
  match::before();
  if(match::phase==match::Setup){
   if(match::dirty){
    layout::render(back.data());
    {std::lock_guard<std::mutex> lock(queueMutex);front.swap(back);pending=true;}
    avail.notify_one();
   }
   std::this_thread::sleep_for(milliseconds(16));
   last=next=steady_clock::now();iterations=callbacks=compressed=0;
   continue;
  }
  rumble::sample();
  retro_run();
  iterations++;
  auto now=steady_clock::now();
  double elapsed=duration<double>(now-last).count();
  if(elapsed>=2.0){
   fprintf(stderr,"VI %.2f present %.2f JPEG %.2f/s, tick %d\n",iterations/elapsed,callbacks/elapsed,compressed/elapsed,tick());
   callbacks=iterations=compressed=unique=0;last=now;
  }
  next+=nanoseconds(16683333);
  if(next+milliseconds(40)<now)next=now;
  std::this_thread::sleep_until(next);
 }
}
