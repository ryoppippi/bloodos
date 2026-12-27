def build-app [
    sdk: path
    project: path
    input: path
    target: path
] {
    let app = $project | path join app
    mkdir ($app | path join src) ($app | path join build)
    cd $app
    cp ($sdk | path join package.blood) .
    cp ($sdk | path join api.blood) src/
    "namespace kernel.app\n\n" | save src/main.blood
    open --raw $input | save --append src/main.blood
    ^env -i $"PATH=($env.PATH | str join (char esep))" $"HOME=($project)" $"TMPDIR=($project)" $"BLOOD_DB=($project)/db" BLOOD_OFFLINE=1 $nu.current-exe --no-config-file ($sdk | path join link.nu)
    cp build/app.elf $target
}

def main [source: path, output: path] {
    let input = $source | path expand
    let target = $output | path expand
    let same = ^test $input -ef $target | complete
    if ($input | path type) != file or ($target | path type) == dir or $same.exit_code != 1 {
        error make {msg: 'Expected a regular source file and a distinct output path'}
    }

    let sdk = $env.FILE_PWD
    let project = mktemp --directory --tmpdir bloodos.XXXXXXXX | path expand
    try {
        build-app $sdk $project $input $target
    } finally {
        rm --recursive --force $project
    }
}
