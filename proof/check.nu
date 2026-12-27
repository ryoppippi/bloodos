def allowed-report [line: string]: nothing -> bool {
    if $line =~ "^'[^']+' does not depend on any axioms$" {
        return true
    }
    let report = $line | parse -r "^'[^']+' depends on axioms: \\[(?<axioms>[^\\]]+)\\]$"
    if ($report | is-empty) {
        return false
    }
    $report.0.axioms | split row ', ' | all { |axiom|
        $axiom in [propext Classical.choice Quot.sound]
    }
}

def check-module [name: string] {
    let source = $"($name).lean"
    cp $"proof/($source)" $source
    let output = ^lean -DwarningAsError=true -o $"($name).olean" $source | complete
    let reports = $output.stdout | lines
    let expected = open --raw $source | lines | where {|line| $line starts-with '#print axioms ' } | length
    if $output.exit_code != 0 or $expected == 0 or ($reports | length) != $expected or not ($reports | all {|line| allowed-report $line }) {
        print -e $output.stdout $output.stderr
        error make {msg: $"Unexpected Lean output for ($name)"}
    }
    print $"($name) verified \(($expected) axiom reports\)"
}

def conformance [engine: string] {
    let result = ^blood test --engine $engine -k 'Lean ' --json | complete
    if $result.exit_code != 0 {
        print -e $result.stdout $result.stderr
        error make {msg: $"Blood conformance failed on ($engine)"}
    }
    let report = $result.stdout | from json --strict
    if not (
        $report.ok == true and $report.requested_engine == $engine
        and $report.picked == 4 and $report.executed == 4 and $report.passed == 4
        and $report.skipped == 0 and $report.refused == 0 and $report.cached == 0
        and ($report.choices | length) == 4
        and ($report.choices | get name | uniq | length) == 4
        and ($report.choices | all {|choice| $choice.observation.engine == $engine and $choice.observation.stop == 'Complete' and $choice.observation.ran == 1 and $choice.observation.budget_reached == false })
    ) {
        print -e $result.stdout
        error make {msg: $"Incomplete Lean conformance on ($engine)"}
    }
    print $"($engine) passed ($report.passed) Lean conformance tests"
    $report.choices | get name | sort
}

def check [project: path] {
    cp -r src package.blood package.lock proof $project
    cd $project
    ^chmod u+w src proof
    $env.LEAN_PATH = $env.PWD
    $env.BLOOD_NO_VERDICT_CACHE = '1'
    for name in [Frames Loader Pipes] {
        check-module $name
    }

    open --raw proof/checks.blood | save src/lean_tests.blood
    ^lean -DwarningAsError=true --run proof/Conformance.lean out>> src/lean_tests.blood
    let vm = conformance vm
    let native = conformance native
    if $vm != $native {
        error make {msg: 'Different Lean conformance tests on vm and native'}
    }
}

def main [] {
    let project = mktemp -d
    try {
        check $project
    } finally {
        rm -rf $project
    }
}
