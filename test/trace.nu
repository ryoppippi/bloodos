export def main [path: path] {
    let events = open --raw $path | lines
    {
        irqs: ($events | where $it =~ 'Taking exception .*\[IRQ\]' | length)
        calls: ($events | where $it =~ 'Taking exception .*\[SVC\]' | length)
        aborts: ($events | where $it =~ 'Taking exception .*\[Data Abort\]' | length)
        returns: ($events | where $it =~ 'from EL0 to EL1' | length)
        runs: (
            $events
            | where $it =~ 'Exception return from AArch64 EL1 to AArch64 EL0'
            | length
        )
    }
}
