use super::*;

fn machine() -> Machine {
    let mut m = Machine::NEW;
    m.boot(BASE as u32);
    m.cpu.vbar = BASE + 0x800;
    m
}

impl Machine {
    fn code(&mut self, offset: usize, word: u32) {
        self.ram[offset..offset + 4].copy_from_slice(&word.to_le_bytes());
    }
    fn descriptor(&mut self, offset: usize, desc: u64) {
        self.ram[offset..offset + 8].copy_from_slice(&desc.to_le_bytes());
    }
    fn mmu(&mut self) {
        self.cpu.ttbr = BASE + 0x1000;
        self.cpu.tcr = 25;
        self.cpu.sctlr = 1;
        self.descriptor(0x1008, BASE | 0x401);
        self.descriptor(0x1000, BASE + 0x2003);
        self.descriptor(0x2000, BASE + 0x3003);
        self.descriptor(0x3000, BASE + 0x44c3);
    }
}

#[test]
fn svc_and_eret_keep_stacks_and_flags_separate() {
    let mut m = machine();
    m.cpu.sp = [BASE + 0x4000, BASE + 0xf000];
    m.cpu.elr = BASE + 0x100;
    m.cpu.spsr = 0xa000_0000;
    m.code(0, 0xd69f03e0);
    m.code(0x100, 0xd4000001);
    m.code(0xc00, 0xd69f03e0);
    assert_eq!(m.run(1), 0);
    assert_eq!(m.cpu.base(31), BASE + 0x4000);
    assert_eq!(m.run(1), 0);
    assert_eq!(m.cpu.pc, BASE + 0xc00);
    assert_eq!(m.cpu.elr, BASE + 0x104);
    assert_eq!(m.cpu.esr, 0x5600_0000);
    assert_eq!(m.cpu.pstate, 0xa000_03c5);
    assert_eq!(m.cpu.base(31), BASE + 0xf000);
    assert_eq!(m.run(1), 0);
    assert_eq!(m.cpu.pstate, 0xa000_0000);
    assert_eq!(m.cpu.pc, BASE + 0x104);
}

#[test]
fn user_faults_allow_the_handler_to_resume_another_entry() {
    for (word, esr) in [
        (0, 0x0200_0000),
        (0xffff_ffff, 0x0200_0000),
        (0x52c0_0000, 0x0200_0000),
        (0xd518_1000, 0x0200_0000),
        (0xd400_0002, 0x0200_0000),
        (0xd400_0003, 0x0200_0000),
        (0xd69f_03e0, 0x0200_0000),
        (0xd53b_e029, 0x6232_f921),
        (0xd503_4fdf, 0x6207_93fe),
        (0xd503_42ff, 0x6207_d3e4),
        (0xd503_207f, 0x07e0_0000),
        (0xd420_0160, 0xf200_000b),
    ] {
        let mut m = machine();
        m.cpu.x[0] = 0x8400_0008;
        m.cpu.x[1] = BASE + 0x100;
        m.cpu.pstate = NZCV;
        m.code(0, word);
        m.code(0xc00, 0xd518_4021);
        m.code(0xc04, 0xd69f_03e0);
        m.code(0x100, 0x9100_0442);
        assert_eq!(m.run(1), 0, "{word:#x}");
        assert_eq!(m.cpu.pc, BASE + 0xc00);
        assert_eq!(m.cpu.elr, BASE);
        assert_eq!(m.cpu.esr, esr, "{word:#x}");
        assert_eq!(m.cpu.spsr, NZCV);
        assert_eq!(m.cpu.sctlr, 0);
        assert_eq!(m.run(3), 0);
        assert_eq!(m.cpu.pstate, NZCV);
        assert_eq!(m.cpu.x[2], 1);
    }
}

#[test]
fn unsupported_kernel_instruction_stops_until_boot() {
    let mut m = machine();
    m.code(0, 0xffff_ffff);
    assert_eq!(m.run(1), 3);
    assert_eq!(m.cpu.instruction, 0xffff_ffff);
    assert_eq!(m.cpu.pc, BASE);
    m.code(0, 0xd503_201f);
    assert_eq!(m.run(1), 3);
    m.boot(BASE as u32);
    assert_eq!(m.run(1), 0);
}

#[test]
fn user_mmio_aborts_before_device_side_effects() {
    for (word, address, esr) in [
        (0xb940_0020, 0x0900_0000, 0x9200_0010),
        (0xb900_0020, 0x0800_0000, 0x9200_0050),
    ] {
        let mut m = machine();
        m.cpu.pstate = 0;
        m.cpu.x[0] = 1;
        m.cpu.x[1] = address;
        m.devices.receive(42);
        m.code(0, word);
        assert_eq!(m.run(1), 0);
        assert_eq!(m.cpu.pc, BASE + 0xc00);
        assert_eq!(m.cpu.elr, BASE);
        assert_eq!(m.cpu.esr, esr);
        assert_eq!(m.cpu.far, address);
        assert_eq!(m.devices.mmio(0x0900_0000, 4, None), Some(42));
        assert_eq!(m.devices.mmio(0x0800_0000, 4, None), Some(0));
    }
}

#[test]
fn faults_preserve_address_origin_and_access() {
    let mut m = machine();
    m.mmu();
    m.cpu.pc = 0;
    m.cpu.pstate = 0;
    m.cpu.x[1] = BASE;
    m.code(0x4000, 0xf9000020);
    assert_eq!(m.run(1), 0);
    assert_eq!(m.cpu.esr, 0x9200_004d);
    assert_eq!(m.cpu.far, BASE);
    assert_eq!(m.cpu.elr, 0);
    assert_eq!(m.cpu.pc, BASE + 0xc00);
    m.code(0xc00, 0xf9400020);
    m.cpu.x[1] = 1 << 39;
    assert_eq!(m.run(1), 0);
    assert_eq!(m.cpu.esr, 0x9600_0004);
    assert_eq!(m.cpu.far, 1 << 39);
    assert_eq!(m.cpu.pc, BASE + 0xa00);
}

#[test]
fn page_permissions_and_translation_faults() {
    let mut m = machine();
    m.mmu();
    for (desc, user, status) in [
        (0, true, 7),
        (3 | 0xc0, true, 11),
        (0x403, true, 15),
        (0x4c3 | (1 << 54), true, 15),
        (0x403 | (1 << 53), false, 15),
        (0x443, false, 15),
    ] {
        m.descriptor(0x3000, BASE + 0x4000 | desc);
        m.cpu.pc = 0x10;
        m.cpu.pstate = if user { 0 } else { 5 };
        assert_eq!(m.run(1), 0);
        let ec = if user { 0x8200_0000 } else { 0x8600_0000 };
        assert_eq!(m.cpu.esr, ec | status);
        assert_eq!(m.cpu.elr, 0x10);
        assert_eq!(m.cpu.far, 0x10);
    }
    m.descriptor(0x3000, BASE + 0x44c3);
    m.cpu.pstate = 0;
    m.code(0x4010, 0xd503201f);
    assert_eq!(m.fetch(0x10), Ok(0xd503201f));
    m.descriptor(0x2000, (BASE + 0x3003) | (1 << 61));
    assert_eq!(m.fetch(0x10), Err(Fault::Abort(Access::Fetch, 0x10, 15)));
}

#[test]
fn tlbi_and_block_mappings() {
    let mut m = machine();
    m.mmu();
    m.code(0x14, 0x11111111);
    m.code(0x4014, 0x22222222);
    assert_eq!(m.fetch(BASE + 0x14), Ok(0x11111111));
    assert_eq!(m.fetch(0x14), Ok(0x22222222));
    m.descriptor(0x2000, BASE | 0x401);
    m.code(0, 0xd508871f);
    assert_eq!(m.run(1), 0);
    assert_eq!(m.fetch(0x14), Ok(0x11111111));
    m.cpu.pstate = 0;
    assert_eq!(m.fetch(0x14), Err(Fault::Abort(Access::Fetch, 0x14, 14)));
}

#[test]
fn split_store_validates_second_page() {
    let mut m = machine();
    m.mmu();
    m.cpu.pstate = 0;
    m.cpu.x[1] = 0xffc;
    m.cpu.x[0] = 0x1234_5678_8765_4321;
    m.descriptor(0x3000, BASE + 0x4443);
    m.descriptor(0x3008, BASE + 0x64c3);
    assert_eq!(
        m.transfer(0xf9000020),
        Err(Fault::Abort(Access::Write, 0x1000, 15))
    );
    assert_eq!(m.ram[0x4ffc..0x5000], [0; 4]);
    m.descriptor(0x3008, BASE + 0x6443);
    m.transfer(0xf9000020).unwrap();
    assert_eq!(m.ram[0x6000..0x6004], [0x78, 0x56, 0x34, 0x12]);
    m.cpu.x[0] = 0;
    m.transfer(0xf9400020).unwrap();
    assert_eq!(m.cpu.x[0], 0x1234_5678_8765_4321);
}

#[test]
fn timer_waits_for_unmask_and_gic_acknowledgement() {
    let mut m = machine();
    for (pa, v) in [
        (0x08000100, 1 << 30),
        (0x08000000, 1),
        (0x08010004, 255),
        (0x08010000, 1),
    ] {
        m.devices.mmio(pa, 4, Some(v)).unwrap();
    }
    m.cpu.x[0] = 100;
    m.cpu.x[1] = 1;
    m.code(0, 0xd51be200);
    m.code(4, 0xd51be221);
    m.code(8, 0xd503207f);
    m.code(12, 0xd50342ff);
    m.code(0xa80, 0xd503201f);
    assert_eq!(m.run(4), 0);
    assert_eq!(m.devices.ticks, 0);
    assert_eq!(m.devices.clock, 102);
    assert_eq!(m.run(1), 0);
    assert_eq!(m.devices.ticks, 1);
    assert_eq!(m.cpu.pc, BASE + 0xa84);
    assert_eq!(m.cpu.elr, BASE + 16);
    assert_eq!(m.devices.mmio(0x0801000c, 4, None), Some(30));
    assert_eq!(m.devices.mmio(0x0801000c, 4, None), Some(1023));
    assert!(!m.devices.irq());
    m.devices.mmio(0x08010010, 4, Some(30)).unwrap();
    assert!(m.devices.irq());
    m.system(0xd51be23f, 0).unwrap();
    assert!(!m.devices.irq());
}

#[test]
fn uart_is_bounded_and_wakes_wfi() {
    let mut m = machine();
    m.code(0, 0xd503207f);
    m.code(4, 0xb9400020);
    m.cpu.x[1] = 0x09000000;
    assert_eq!(m.run(2), 1);
    assert_eq!(m.devices.mmio(0x09000018, 4, None), Some(0x90));
    for i in 0..1024 {
        assert!(m.devices.receive((i + 1) as u8))
    }
    assert!(!m.devices.receive(9));
    assert_eq!(m.run(1), 1);
    for (pa, v) in [
        (0x08000000, 1),
        (0x08010004, 255),
        (0x08010000, 1),
        (0x08000820, 1 << 8),
        (0x08000104, 2),
    ] {
        m.devices.mmio(pa, 4, Some(v)).unwrap();
    }
    assert_eq!(m.run(1), 1);
    m.devices.mmio(0x09000038, 4, Some(0x50)).unwrap();
    assert_eq!(m.run(1), 0);
    assert_eq!(m.devices.mmio(0x0801000c, 4, None), Some(33));
    assert_eq!(m.devices.mmio(0x0801000c, 4, None), Some(1023));
    m.devices.mmio(0x08010010, 4, Some(33)).unwrap();
    assert!(m.devices.irq());
    m.devices.mmio(0x08000184, 4, Some(2)).unwrap();
    assert!(!m.devices.irq());
    assert_eq!(m.cpu.x[0], 1);
    assert!(m.devices.receive(9));
    for i in 1..1024 {
        assert_eq!(m.devices.mmio(0x09000000, 4, None), Some((i + 1) & 255))
    }
    assert_eq!(m.devices.mmio(0x09000000, 4, None), Some(9));
}

#[test]
fn stack_and_signed_loads() {
    let mut m = machine();
    m.cpu.sp[1] = BASE + 0x800;
    m.cpu.x[1] = BASE + 0x100;
    m.cpu.x[2] = u64::MAX;
    m.transfer(0xa9bf0be1).unwrap();
    assert_eq!(m.cpu.base(31), BASE + 0x7f0);
    m.transfer(0xa8c113e3).unwrap();
    assert_eq!(m.cpu.x[3], BASE + 0x100);
    assert_eq!(m.cpu.x[4], u64::MAX);
    assert_eq!(m.cpu.base(31), BASE + 0x800);
    m.ram[0xff] = 0x80;
    m.transfer(0x38e2c820).unwrap();
    assert_eq!(m.cpu.x[0], 0xffff_ff80);
    m.code(0x100, 0x80000001);
    m.transfer(0xb8804420).unwrap();
    assert_eq!(m.cpu.x[0], 0xffff_ffff_8000_0001);
    assert_eq!(m.cpu.x[1], BASE + 0x104);
}

#[test]
fn flags_arithmetic_and_conditions() {
    let mut c = Cpu::RESET;
    c.x[1] = 1;
    c.x[2] = u64::MAX;
    c.integer(0xab020020).unwrap();
    assert_eq!(c.pstate, 0x6000_0000);
    c.integer(0xba020020).unwrap();
    assert_eq!(c.x[0], 1);
    assert_eq!(c.pstate, 0x2000_0000);
    c.integer(0xfa451822).unwrap();
    assert_eq!(c.pstate, 0x8000_0000);
    c.integer(0x5a82b420).unwrap();
    assert_eq!(c.x[0], 1);
    c.x[1] = 0x7fff_ffff;
    c.integer(0x6b020020).unwrap();
    assert_eq!(c.pstate, 0x9000_0000);
    assert!(c.condition(10));
    assert!(!c.condition(11));
}

#[test]
fn integer_operations() {
    let mut c = Cpu::RESET;
    let min = 1u64 << 63;
    let max = u64::MAX;
    for (word, a, b, result) in [
        (0x0b228020, 1, 0xff, 0),
        (0x9ba20c20, max, 2, 0x2_0000_0001),
        (0x9b427c20, min, 3, max - 1),
        (0x9bc27c20, max, max, max - 1),
        (0x1ac20820, max, 2, 0x7fff_ffff),
        (0x9ac20c20, min, max, min),
        (0x9ac20c20, 33, 0, 0),
        (0x9b028c20, 2, 3, max - 2),
        (0x13822020, 0xaa, 0x12345678, 0xaa123456),
        (0xb3781020, 0x13, 0, 0x13ff),
        (0x13083020, 0x1300, 0, 0xffff_fff3),
        (0xd3483020, 0x1300, 0, 0x13),
        (0x9204cc20, max, 0, 0xf0f0_f0f0_f0f0_f0f0),
        (0xaae21420, 0, 1, !(1 << 59)),
        (0x93407c20, 0x8000_0000, 0, 0xffff_ffff_8000_0000),
        (0x5ac00020, 1, 0, 1 << 31),
        (0xdac00820, 1, 0, 1 << 24),
        (0x5ac00820, 0xabcdef12, 0, 0x12efcdab),
        (0xdac01020, 0, 0, 64),
        (0x5ac01420, max, 0, 31),
        (0x9ac22020, 1, 68, 16),
        (0x1ac22c20, 1, 33, 1 << 31),
    ] {
        c.x[..4].copy_from_slice(&[0xff, a, b, 3]);
        assert_eq!(c.integer(word), Ok(()), "{word:08x}");
        assert_eq!(c.x[0], result, "{word:08x}");
    }
}

#[test]
fn bad_branch_target_reports_pc_alignment() {
    let mut m = machine();
    m.cpu.pc += 2;
    m.cpu.pstate = 0;
    assert_eq!(m.run(1), 0);
    assert_eq!(m.cpu.pc, BASE + 0xc00);
    assert_eq!(m.cpu.far, BASE + 2);
    assert_eq!(m.cpu.esr, 0x8a00_0000);
}

#[test]
fn branch_loop_obeys_the_budget() {
    let mut m = machine();
    m.code(0, 0x91000421);
    m.code(4, 0x17ffffff);
    assert_eq!(m.run(15), 0);
    assert_eq!(m.cpu.x[1], 8);
    assert_eq!(m.cpu.pc, BASE + 4);
    assert_eq!(m.run(9), 0);
    assert_eq!(m.cpu.x[1], 12);
    assert_eq!(m.cpu.pc, BASE);
}

#[test]
fn neighbouring_priority_bytes_leave_the_timer_priority_intact() {
    let mut m = machine();
    let devices = &mut m.devices;
    devices.mmio(0x0800_041c, 4, Some(0x0080_0000)).unwrap();
    for (pa, size) in [(0x0800_041c, 1), (0x0800_041d, 1), (0x0800_041c, 2)] {
        let _ = devices.mmio(pa, size, Some(0));
        assert_eq!(devices.mmio(0x0800_041e, 1, None), Some(0x80));
    }
    devices.mmio(0x0800_041e, 1, Some(0x40)).unwrap();
    assert_eq!(devices.mmio(0x0800_041e, 1, None), Some(0x40));
}
