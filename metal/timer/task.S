.global task_entry
task_entry:
    adr x0, count
    ret
count:
    add x1, x1, #1
    b count
