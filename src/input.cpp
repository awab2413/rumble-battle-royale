// WPSE01 US. A four-channel browser controller backend for the original
// ks_wpad update. A Wiimote sample is produced every in-game input tick.
using u32=unsigned int;
struct Slot { volatile u32 held; u32 previous, tick; };
static Slot* const slots = reinterpret_cast<Slot*>(0x801b19a0);
extern "C" int Sample(unsigned channel, volatile u32* kpad) {
 Slot& pad=slots[channel];
 const u32 held=pad.held, change=held^pad.previous;
 kpad[0]=held;
 kpad[1]=held&change;
 kpad[2]=pad.previous&change;
 pad.previous=held;
 ++pad.tick;
 for(unsigned i=3;i<44;i++) kpad[i]=0;
 kpad[5]=0x3f800000; // stationary remote, face up
 kpad[6]=0x3f800000;
 return 1;
}
