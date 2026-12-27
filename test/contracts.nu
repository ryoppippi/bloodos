export def in-project [body: closure] {
    let project = mktemp -d
    try {
        do $body $project
    } finally {
        rm -rf $project
    }
}

export def expect-rejection [diagnostic: string, ...args: string] {
    let result = ^blood ...$args | complete
    if $result.exit_code == 0 or not ([$result.stdout $result.stderr] | any {|output| $output | str contains $diagnostic }) {
        print -e $result.stdout $result.stderr
        error make {msg: $"Expected Blood to reject the example with '($diagnostic)'"}
    }
}

def reject [reason: string, source: string] {
    $"namespace kernel\n\n($source)\n" | save -f src/rejected.blood
    expect-rejection $"rejected ($reason):" check
    print $"Rejected ($reason) as expected"
}

export def main [] {
    in-project {|project|
        cp -r src package.blood package.lock blood-lint.json $project
        cd $project
        ^chmod u+w src
        ^blood check

        reject service_wiring 'priv fn unmarked_io() {
    put(65)
}'
        reject use_after_move 'priv fn free_twice(mut frames: Frames, move space: Space) {
    release(mut frames, move space)
    release(mut frames, move space)
}'
        reject service_wiring 'priv fn change_cpu() needs { Clock } {
    Cpu.stop_timer()
}'
    }
}
