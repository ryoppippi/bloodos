def main [] {
    let target = $env.PWD | path join build machine.wasm
    mkdir ($target | path dirname)
    cd $env.FILE_PWD
    $env.BLOOD_CPU = 'generic'
    ^blood build machine.main --target wasm32-unknown-unknown --emit cdylib --release -o $target
}
