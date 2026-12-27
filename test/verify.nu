use contracts.nu
use sdk-contracts.nu

def verify [engine: string]: nothing -> list<string> {
    let result = ^blood test --engine $engine --tag verify --timeout 180 --json | complete
    if $result.exit_code != 0 {
        print -e $result.stdout $result.stderr
        error make {msg: $"Blood model check failed on ($engine)"}
    }

    let report = $result.stdout | from json --strict
    let names = $report.choices | get name | sort
    let complete = $report.choices | all { |choice|
        let observation = $choice.observation
        $observation.engine == $engine and $observation.stop == 'Complete' and $observation.ran == 1 and $observation.budget_reached == false
    }
    if not (
        $report.ok == true and $report.requested_engine == $engine
        and $report.picked == 11 and $report.executed == 11 and $report.passed == 11
        and $report.skipped == 0 and $report.refused == 0 and $report.cached == 0
        and ($names | length) == 11 and ($names | uniq | length) == 11 and $complete
    ) {
        print -e $result.stdout
        error make {msg: $"Incomplete Blood model check on ($engine)"}
    }

    print $"($engine) passed ($report.passed) model checks"
    $names
}

def main [] {
    $env.BLOOD_NO_VERDICT_CACHE = '1'
    let vm = verify vm
    print ($vm | each { str replace -r '^kernel\.' '' } | str join "\n")
    let native = verify native
    if $vm != $native {
        error make {msg: $"Different model checks on vm ($vm) and native ($native)"}
    }

    contracts
    sdk-contracts
}
