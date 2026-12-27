use super::{mask, sign, Access, Fault, Machine, Result, BASE};

const PA: u64 = 0x0000_ffff_ffff_f000;

impl Machine {
    fn physical<const N: usize>(&self, pa: u64) -> Option<[u8; N]> {
        let offset = usize::try_from(pa.checked_sub(BASE)?).ok()?;
        self.ram.get(offset..)?.first_chunk().copied()
    }

    fn translate(&self, va: u64, access: Access) -> Result<u64> {
        let cpu = &self.cpu;
        if cpu.sctlr & 1 == 0 {
            return Ok(va);
        }
        let fault = |status| Fault::Abort(access, va, status);
        if cpu.tcr & 0xc03f != 25 {
            return Err(Fault::UnsupportedTranslation);
        }
        if va >> 39 != 0 {
            return Err(fault(4));
        }
        if cpu.tcr & 0x80 != 0 {
            return Err(fault(5));
        }
        let mut table = cpu.ttbr & PA;
        let mut restrictions = 0;
        for level in 1..=3 {
            let shift = 39 - 9 * level;
            let slot = table + ((va >> shift) & 511) * 8;
            let desc = u64::from_le_bytes(self.physical(slot).ok_or_else(|| fault(0x14 + level))?);
            if desc & 1 == 0 || level == 3 && desc & 2 == 0 {
                return Err(fault(4 + level));
            }
            if level < 3 && desc & 2 != 0 {
                table = desc & PA;
                restrictions |= desc;
                continue;
            }
            let offset = (1u64 << shift) - 1;
            if desc & PA & offset != 0 {
                return Err(fault(4 + level));
            }
            if desc & 0x400 == 0 {
                return Err(fault(8 + level));
            }
            let user = desc & 0x40 != 0 && restrictions & (1 << 61) == 0;
            let readonly = desc & 0x80 != 0 || restrictions & (1 << 62) != 0;
            let xn = if cpu.user() {
                desc & (1 << 54) != 0 || restrictions & (1 << 60) != 0
            } else {
                desc & (1 << 53) != 0 || restrictions & (1 << 59) != 0 || user && !readonly
            };
            if cpu.user() && !user
                || access == Access::Write && readonly
                || access == Access::Fetch && (xn || cpu.sctlr & (1 << 19) != 0 && !readonly)
            {
                return Err(fault(12 + level));
            }
            return Ok(desc & PA | va & offset);
        }
        unreachable!()
    }

    pub(super) fn fetch(&self, va: u64) -> Result<u32> {
        if va & 3 != 0 {
            return Err(Fault::PcAlignment);
        }
        let pa = self.translate(va, Access::Fetch)?;
        self.physical(pa)
            .map(u32::from_le_bytes)
            .ok_or(Fault::Abort(Access::Fetch, va, 0x10))
    }

    fn offset(&self, pa: u64, size: usize) -> Option<usize> {
        let off = usize::try_from(pa.checked_sub(BASE)?).ok()?;
        (self.ram.len().checked_sub(size)? >= off).then_some(off)
    }

    fn data(&mut self, va: u64, size: usize, write: Option<u64>) -> Result<u64> {
        let access = if write.is_some() {
            Access::Write
        } else {
            Access::Read
        };
        if self.cpu.sctlr & 2 != 0 && va & (size as u64 - 1) != 0 {
            return Err(Fault::Abort(access, va, 0x21));
        }
        let pa = self.translate(va, access)?;
        let first = size.min(4096 - (va as usize & 4095));
        if first == size && pa < BASE && !self.cpu.user() {
            return self
                .devices
                .mmio(pa, size, write)
                .ok_or(Fault::Abort(access, va, 0x10));
        }
        let start = self
            .offset(pa, first)
            .ok_or(Fault::Abort(access, va, 0x10))?;
        // Validate both translations before changing either half of a split store.
        let end = if first == size {
            0
        } else {
            let second = va.wrapping_add(first as u64);
            self.offset(self.translate(second, access)?, size - first)
                .ok_or(Fault::Abort(access, second, 0x10))?
        };
        let mut bytes = write.unwrap_or(0).to_le_bytes();
        let (lo, hi) = bytes[..size].split_at_mut(first);
        for (off, part) in [(start, lo), (end, hi)] {
            let ram = &mut self.ram[off..off + part.len()];
            if write.is_some() {
                ram.copy_from_slice(part)
            } else {
                part.copy_from_slice(ram)
            }
        }
        Ok(u64::from_le_bytes(bytes))
    }

    pub(super) fn transfer(&mut self, i: u32) -> Result<()> {
        let cpu = &self.cpu;
        let d = i & 31;
        let n = (i >> 5) & 31;
        let base = cpu.base(n);
        let size = i >> 30;
        let mode = (i >> 23) & 3;
        let mut address = base;
        let mut update = None;
        if i & 0x3e00_0000 == 0x2800_0000 {
            let load = i & (1 << 22) != 0;
            let t = (i >> 10) & 31;
            if size == 3 || size == 1 && (!load || mode == 0) {
                return Err(Fault::Unsupported);
            }
            let width = if size == 2 { 8 } else { 4 };
            let dest = base.wrapping_add(sign((i >> 15 & 127) as u64, 7).wrapping_mul(width));
            if mode != 1 {
                address = dest;
            }
            let second = address.wrapping_add(width);
            if load {
                let extend = |v| if size == 1 { sign(v, 32) } else { v };
                let a = self.data(address, width as usize, None)?;
                let b = self.data(second, width as usize, None)?;
                self.cpu.set(d, extend(a));
                self.cpu.set(t, extend(b));
            } else {
                let (a, b) = (cpu.reg(d), cpu.reg(t));
                self.data(address, width as usize, Some(a))?;
                self.data(second, width as usize, Some(b))?;
            }
            if mode & 1 != 0 {
                self.cpu.set_base(n, dest)
            }
            return Ok(());
        }
        if i & 0x3f00_0000 == 0x1800_0000 {
            let va = cpu
                .pc
                .wrapping_add(sign((i >> 5 & 0x7ffff) as u64, 19) << 2);
            if size == 3 {
                return Ok(());
            } // PRFM
            let value = self.data(va, if size == 1 { 8 } else { 4 }, None)?;
            self.cpu
                .set(d, if size == 2 { sign(value, 32) } else { value });
            return Ok(());
        }
        let op = i >> 22 & 3;
        let width = 1usize << size;
        match i & 0x3f00_0000 {
            0x3900_0000 => address = base.wrapping_add(((i >> 10 & 4095) as u64) << size),
            0x3800_0000 if i & (1 << 21) == 0 => {
                let kind = i >> 10 & 3;
                if kind == 2 {
                    return Err(Fault::Unsupported);
                }
                let dest = base.wrapping_add(sign((i >> 12 & 511) as u64, 9));
                if kind != 1 {
                    address = dest
                }
                if kind & 1 != 0 {
                    update = Some(dest)
                }
            }
            0x3800_0000 if i & 0x0020_0c00 == 0x0020_0800 && i & 0x4000 != 0 => {
                let r = cpu.reg(i >> 16 & 31);
                let offset = match i >> 13 & 7 {
                    2 => r & mask(32),
                    6 => sign(r, 32),
                    _ => r,
                };
                address = base.wrapping_add(offset << if i & 0x1000 != 0 { size } else { 0 });
            }
            _ => return Err(Fault::Unsupported),
        }
        if op == 0 {
            self.data(address, width, Some(cpu.reg(d)))?;
        } else {
            if op == 2 && size == 3 && update.is_none() {
                return Ok(());
            } // PRFM
            if op == 3 && size >= 2 || op == 2 && size == 3 {
                return Err(Fault::Unsupported);
            }
            let mut value = self.data(address, width, None)?;
            if op >= 2 {
                value = sign(value, 8 << size)
            }
            if op == 3 {
                value &= mask(32)
            }
            self.cpu.set(d, value);
        }
        if let Some(dest) = update {
            self.cpu.set_base(n, dest)
        }
        Ok(())
    }
}
