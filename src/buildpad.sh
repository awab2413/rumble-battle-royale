set -e
"${ZIG:-zig}" c++ -target powerpc-freestanding -fno-exceptions -fno-rtti -ffreestanding -fno-stack-protector -fno-pic -Oz -c input.cpp -o pad.o
python3 elf.py
python3 pad.py "$1"
wc -c pad.bin
