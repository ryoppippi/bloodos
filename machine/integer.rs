use super::{mask, sign, Cpu, Fault, Result, NZCV};

fn shift(x: u64, kind: u32, count: u32, width: u32) -> Result<u64> {
    if count >= width {
        return Err(Fault::Unsupported);
    }
    let x = x & mask(width);
    Ok(match kind {
        0 => x << count,
        1 => x >> count,
        2 => ((sign(x, width) as i64) >> count) as u64,
        _ if width == 32 => (x as u32).rotate_right(count) as u64,
        _ => x.rotate_right(count),
    } & mask(width))
}

fn logical_mask(i: u32, width: u32) -> Result<u64> {
    let s = i >> 10 & 63;
    let code = (i >> 16 & 64) | (!s & 63);
    if code < 2 {
        return Err(Fault::Unsupported);
    }
    let len = 1 << (31 - code.leading_zeros());
    let ones = (s & (len - 1)) + 1;
    if len > width || ones == len {
        return Err(Fault::Unsupported);
    }
    let rot = i >> 16 & (len - 1);
    let mut value = (mask(ones) >> rot | mask(ones).wrapping_shl(len - rot)) & mask(len);
    let mut n = len;
    while n < width {
        value |= value << n;
        n *= 2;
    }
    Ok(value)
}

impl Cpu {
    pub(super) fn condition(&self, cond: u32) -> bool {
        let n = self.pstate & 0x8000_0000 != 0;
        let z = self.pstate & 0x4000_0000 != 0;
        let c = self.pstate & 0x2000_0000 != 0;
        let v = self.pstate & 0x1000_0000 != 0;
        let yes = match cond >> 1 {
            0 => z,
            1 => c,
            2 => n,
            3 => v,
            4 => c && !z,
            5 => n == v,
            6 => !z && n == v,
            _ => return true,
        };
        yes ^ (cond & 1 != 0)
    }

    fn flags(&mut self, value: u64, width: u32, carry: bool, overflow: bool) {
        self.pstate = (self.pstate & !NZCV)
            | (value >> (width - 1)) << 31
            | u64::from(value == 0) << 30
            | u64::from(carry) << 29
            | u64::from(overflow) << 28;
    }

    fn add(&mut self, a: u64, b: u64, i: u32, width: u32, carry: bool) -> u64 {
        let a = a & mask(width);
        let b = (if i & (1 << 30) != 0 { !b } else { b }) & mask(width);
        let sum = (a as u128) + (b as u128) + (carry as u128);
        let value = sum as u64 & mask(width);
        if i & 0x2000_0000 != 0 {
            let overflow = ((a ^ value) & (b ^ value)) >> (width - 1) != 0;
            self.flags(value, width, sum >> width != 0, overflow);
        }
        value
    }

    pub(super) fn integer(&mut self, i: u32) -> Result<()> {
        let d = i & 31;
        let n = i >> 5 & 31;
        let m = i >> 16 & 31;
        let width = if i >> 31 == 0 { 32 } else { 64 };
        let bits = mask(width);
        let a = self.reg(n) & bits;
        let b = self.reg(m) & bits;
        let op = i >> 29 & 3;
        let k = i >> 22 & 3;
        let count = i >> 10 & 63;
        let r = i >> 16 & 63;
        let mut sp = false;
        let value = match i {
            _ if i & 0x1f00_0000 == 0x1000_0000 => {
                let offset = sign(((i >> 5 & 0x7ffff) << 2 | op) as u64, 21);
                let addr = if width == 64 {
                    (self.pc & !4095).wrapping_add(offset << 12)
                } else {
                    self.pc.wrapping_add(offset)
                };
                self.set(d, addr);
                return Ok(());
            }
            _ if i & 0x1f80_0000 == 0x1280_0000 => {
                let pos = (i >> 21 & 3) * 16;
                if pos >= width {
                    return Err(Fault::Unsupported);
                }
                let imm = ((i >> 5 & 0xffff) as u64) << pos;
                match op {
                    0 => !imm,
                    2 => imm,
                    3 => self.reg(d) & !(0xffff << pos) | imm,
                    _ => return Err(Fault::Unsupported),
                }
            }
            _ if i & 0x1f80_0000 == 0x1100_0000 => {
                sp = op & 1 == 0;
                let imm = ((i >> 10 & 4095) as u64) << (k * 12);
                self.add(self.base(n), imm, i, width, op >= 2)
            }
            _ if i & 0x1f20_0000 == 0x0b00_0000 && k != 3 => {
                self.add(a, shift(b, k, count, width)?, i, width, op >= 2)
            }
            _ if i & 0x1fe0_0000 == 0x0b20_0000 => {
                sp = op & 1 == 0;
                let ext = i >> 13 & 7;
                let len = 8 << (ext & 3);
                if count & 7 > 4 {
                    return Err(Fault::Unsupported);
                }
                let right = if ext < 4 { b & mask(len) } else { sign(b, len) };
                self.add(self.base(n), right << (count & 7), i, width, op >= 2)
            }
            _ if i & 0x1fe0_fc00 == 0x1a00_0000 => {
                self.add(a, b, i, width, self.pstate & 0x2000_0000 != 0)
            }
            _ if i & 0x3fe0_0410 == 0x3a40_0000 => {
                if self.condition(i >> 12 & 15) {
                    self.add(
                        a,
                        if i & 0x800 != 0 { m as u64 } else { b },
                        i,
                        width,
                        op >= 2,
                    );
                } else {
                    self.pstate = self.pstate & !NZCV | ((i & 15) as u64) << 28;
                }
                return Ok(());
            }
            _ if i & 0x3fe0_0800 == 0x1a80_0000 => {
                if self.condition(i >> 12 & 15) {
                    a
                } else {
                    (if op == 2 { !b } else { b }).wrapping_add((i >> 10 & 1) as u64)
                }
            }
            _ if i & 0x1f00_0000 == 0x0a00_0000 || i & 0x1f80_0000 == 0x1200_0000 => {
                let right = if i & 0x1000_0000 != 0 {
                    sp = op != 3;
                    logical_mask(i, width)?
                } else {
                    shift(b, k, count, width)? ^ if i & 0x20_0000 != 0 { bits } else { 0 }
                };
                match op {
                    0 => a & right,
                    1 => a | right,
                    2 => a ^ right,
                    _ => {
                        self.flags(a & right, width, false, false);
                        a & right
                    }
                }
            }
            _ if i & 0x1f80_0000 == 0x1300_0000
                && k == i >> 31
                && count < width
                && r < width
                && op != 3 =>
            {
                let (src, pos, len) = if count >= r {
                    (a >> r, 0, count - r + 1)
                } else {
                    (a, width - r, count + 1)
                };
                let field = mask(len);
                match op {
                    0 => sign(src, len) << pos,
                    1 => (self.reg(d) & !(field << pos)) | ((src & field) << pos),
                    _ => (src & field) << pos,
                }
            }
            _ if i & 0x7fa0_0000 == 0x1380_0000 && k & 1 == i >> 31 && count < width => {
                if count == 0 {
                    b
                } else {
                    a << (width - count) | b >> count
                }
            }
            _ if i & 0x7fe0_0000 == 0x1ac0_0000 => match count {
                2 | 3 if b == 0 => 0,
                2 => a / b,
                3 => (sign(a, width) as i64).wrapping_div(sign(b, width) as i64) as u64,
                8..=11 => shift(a, count & 3, b as u32 & (width - 1), width)?,
                _ => return Err(Fault::Unsupported),
            },
            _ if i & 0x7fff_0000 == 0x5ac0_0000 => match count {
                0 => a.reverse_bits() >> (64 - width),
                1 => (a & 0x00ff_00ff_00ff_00ff) << 8 | (a & 0xff00_ff00_ff00_ff00) >> 8,
                2 => a.swap_bytes().rotate_left(32),
                3 if width == 64 => a.swap_bytes(),
                4 => (a.leading_zeros() - (64 - width)) as u64,
                5 => {
                    (if a >> (width - 1) == 0 { a } else { !a & bits }).leading_zeros() as u64
                        - (65 - width) as u64
                }
                _ => return Err(Fault::Unsupported),
            },
            _ if i & 0x7f00_0000 == 0x1b00_0000 => {
                let acc = self.reg(i >> 10 & 31);
                let product = match i >> 21 & 7 {
                    0 => a.wrapping_mul(b),
                    1 if width == 64 => sign(a, 32).wrapping_mul(sign(b, 32)),
                    5 if width == 64 => (a & mask(32)) * (b & mask(32)),
                    2 if width == 64 && i & 0xfc00 == 0x7c00 => {
                        self.set(d, ((a as i64 as i128 * b as i64 as i128) >> 64) as u64);
                        return Ok(());
                    }
                    6 if width == 64 && i & 0xfc00 == 0x7c00 => {
                        self.set(d, ((a as u128 * b as u128) >> 64) as u64);
                        return Ok(());
                    }
                    _ => return Err(Fault::Unsupported),
                };
                if i & 0x8000 == 0 {
                    acc.wrapping_add(product)
                } else {
                    acc.wrapping_sub(product)
                }
            }
            _ => return Err(Fault::Unsupported),
        } & bits;
        if sp {
            self.set_base(d, value)
        } else {
            self.set(d, value)
        }
        Ok(())
    }
}
