// Optional cross-check of the web port against the actual accelerator headers.
// This executable has only the synthetic actor and script signatures below.
#include <cstdio>
#include <cstring>
#include <vector>
#include <unistd.h>

static int pads[4];
static void pad(int i, int mask) { pads[i] = mask; }
#include "rules.h"

using party::read;
using party::write;
using U = std::uint32_t;
constexpr U code = 0x91bdde20 + 32;
constexpr U session = 0x80100000, manager = 0x91600000, map = 0x80200000, id = 0x91600100;
constexpr U gate(int i) { return 0x91c0d0b4 + i * 0x78a0; }
constexpr U player(int i) { return 0x80110000 + i * 0x1000; }
constexpr U actor(int i) { return 0x91500000 + i * 0x1000; }
constexpr U toy(int i) { return 0x92200000 + i * 0x100; }
static void scalar(U p, float x) {
    U word;
    std::memcpy(&word, &x, 4);
    write(p, word);
}

static void setup() {
    write(0x804b9000, session);
    write(session + 0xc4c, manager);
    write(manager + 0x20, map);
    write(map + 12, id);
    write(id, 0x702);
    write(0x80097e8c, 0x38810028);
    write(0x80097e90, 0x4bff17f1);
    write(0x80097e9c, 0x48060665);
    write(0x801b191c, 0x4e800020);
    write(0x801b1920, 0xc0030b94);
    write(0x801b199c, 0x901b0058);
    write(code - 32, 0x706b1a20);
    write(code - 24, 61272);
    auto set = [](U pc, U word) { write(code + pc * 4, word); };
    set(0x343, 0x1c000421);
    set(0x31b0, 0x27000000);
    set(0x31b1, 0x1a000a4c);
    set(0x295a, 0x27000000);
    set(0x295b, 0x1b0001de);
    set(0x295d, 0x0a000044);
    set(0x37fc, 0x1a001dc0);
    set(0x37fe, 0x19ff0002);
    set(0x35b9, 0x19010003);
    set(0x366, 0x19010001);
    set(0x36a, 0x19010001);
    for (int i = 0; i < 4; i++) {
        write(gate(i) - 12, 0x19010002);
        write(gate(i) - 8, 0x40000001);
        write(gate(i) - 4, 0x0d000000);
        write(gate(i), 0x1d001246);
        write(gate(i) + 4, 0x1b00007b);
        write(session + 0x44 + 8 * i, player(i));
        write(player(i), 0x803a9320);
        write(player(i) + 0x10, 1 << 24);
        write(player(i) + 0x60, actor(i));
        write(actor(i), 0x803a9448);
        write(actor(i) + 0x14, 1);
    }
    for (int i = 0; i < 12; i++) {
        const U t = toy(i);
        write(t, t);
        write(t + 4, t + 0x80);
        write(t + 0x84, 3);
        write(t + 0x10, t + 0x90);
        write(t + 0x90, (i + 1) << 23);
        write(t + 0x1c, i % 2 ? 0 : 2);
        write(t + 0x54, 500 + i);
    }
}

int main() {
    std::vector<unsigned char> one(24 << 20), two(64 << 20);
    party::init(one.data(), two.data());
    setup();
    match::restore(one.data(), two.data());
    if (!match::installed || !abilities::code || party::ng != 4) return 1;
    std::printf("%u", read(0x80097e8c));
    for (int i = 0; i < 9; i++) std::printf(" %u", read(0x801b1920 + i * 4));
    for (U pc = 0x366; pc < 0x3ce; pc++) std::printf(" %u", read(code + pc * 4));
    for (U pc : {0x31b0, 0x37fe, 0x295a}) std::printf(" %u", read(code + pc * 4));
    std::puts("");

    bots::reset(14);
    match::phase = match::Ring;
    match::mask = 14;
    match::joined = 15;
    match::lives = 3;
    for (int i = 0; i < 4; i++) {
        party::set(i, toy(4 + i), toy(8 + i));
        match::wasBench[i] = 2;
    }
    int active[4] = {0, 1, 2, 3};
    for (int frame = 0; frame < 2000; frame++) {
        write(map + 0x18, frame % 400 < 13 ? 1 << 24 : 0);
        match::input[0] = 4 | 1024 | (frame % 360 < 4 ? 2048 : 0) | (frame % 32 < 16 ? 768 : 0);
        for (int i = 0; i < 4; i++) {
            const int t = frame - i * 19;
            if (t == 360 || t == 1160) {
                active[i] += 4;
                write(player(i) + 0x30, 0);
                write(player(i) + 0x34, 0);
            }
            const U ppd = toy(active[i]);
            write(actor(i) + 0xfc, ppd);
            write(player(i) + 0x28, ppd);
            scalar(actor(i) + 0x30, ((frame * (i + 1) + i * 11) % 97 - 48) / 16.0f);
            scalar(actor(i) + 0x38, ((frame * (i + 4) + i * 29) % 101 - 50) / 16.0f);
            bool ko = (t >= 300 && t < 360) || (t >= 1100 && t < 1160) || t >= 1900;
            write(ppd + 0x6c, ko ? 0 : 500 - ((frame + i * 27) / 7) % 300);
        }
        match::before();
        std::printf("%u", read(gate(0)));
        for (int i = 0; i < 4; i++) {
            const auto &s = abilities::state[i];
            std::printf(" %d %d %d %d %d %d %d %d %d %d %u", pads[i], s.shield, s.cooldown,
                s.energy, s.locked, s.sprinting, bots::brain[i].target, party::bench[i],
                party::delay[i], match::swapping[i], read(player(i) + 0x30));
        }
        std::puts("");
    }
}
