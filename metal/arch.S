.global mmio_read, mmio_write, timer_hz, timer_stop, timer_now, idle, fault_address
mmio_read:
    ldr w0, [x0]
    dmb sy
    ret
mmio_write:
    dmb sy
    str w1, [x0]
    ret
timer_hz:
    mrs x0, cntfrq_el0
    ret
timer_now:
    isb
    mrs x0, cntpct_el0
    ret
fault_address:
    mrs x0, far_el1
    ret
idle:
    dsb sy
    wfi
    ret
timer_stop:
    msr cntp_ctl_el0, xzr
    isb
    ret
