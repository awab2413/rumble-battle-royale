// Script word constructors for the verified US v1 arena patches.
export const INT = n => 0x40000000 | (n & 0xffffff)
export const GET = n => 0x19000000 | n
export const SET = n => 0x0a000000 | n
export const NATIVE = n => 0x1b000000 | n
export const CALL = pc => 0x1a000000 | pc
export const JUMP = pc => 0x1c000000 | pc
export const FALSE = pc => 0x1d000000 | pc
export const TRUE = pc => 0x24000000 | pc
export const ADD = 0x05000000, SUB = 0x06000000, GT = 0x0d000000
export const DROP = 0x1f000000, RETURN = 0x1e000000
export const word = (base, pc) => base + 32 + 4 * pc
export const floatWord = value => new Uint32Array(new Float32Array([value]).buffer)[0]
