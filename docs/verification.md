# Bounded kernel verification

Run `blood test --engine vm` and `blood test --engine native`. The three
host tests use Blood 0.0.24's `verify.Model`. Each requires exhaustive
exploration and checks the state count. Reaching a safety cap fails the test.

| Model | States | Cap | Checked behaviour |
| --- | ---: | ---: | --- |
| Task table | 25 | 40 | Starting with PIDs 1–6, claim through PID 9, attempt to reap either service or any issued PID from 7 onwards. Compare acceptance, live PID set, next PID and free pages against seven pages per task. |
| Mailbox | 83 | 128 | PID 1 sends up to five numbered packets per worker to a four-entry FIFO. Interleave non-blocking reads, full and empty attempts, one replacement of PID 3 by PID 4 in the same slot and sends to the retired PID. Compare packet results and occupancy. |
| Rotation | 5 | 16 | With workers in slots 2 and 7 always ready, slot 1 waiting for mail and slot 0 ready or waiting for input at every dispatch, require a valid selection and service of slot 7 within three dispatches. |

The first two tests use `conform` to replay a representative path to each
model state and compare outgoing transitions with kernel helpers. Histories
with the same observations can hide different internal states. The mailbox
bound exercises wraparound and slot reuse. PIDs themselves are never reused.

The rotation model calls `choose` and supplies the next cursor. Its negative
control restarts at slot zero and must violate the bound. The guarantee assumes
dispatches continue. These tests do not execute the scheduling loop, hardware,
interrupts or address translation, or establish fairness for arbitrary workloads.
