use contracts.nu [in-project expect-rejection]

def write-app [effect: string, statement: string] {
    $"namespace kernel.app\npub fn app\(\) -> u8 needs { ($effect) } { ($statement); 0 }\n" | save -f src/main.blood
}

export def main [] {
    in-project { |project|
        mkdir ($project | path join src)
        cp sdk/package.blood $project
        cp sdk/api.blood ($project | path join src)
        cd $project
        for example in [
            [effect statement];
            [Output 'let _ = read_byte()']
            [Input 'let _ = print("no")']
            [Output 'let _ = uptime_ms()']
            [Clock 'yield_now()']
        ] {
            write-app $example.effect $example.statement
            expect-rejection 'rejected service_wiring' check
            print $"Rejected ($example.statement) with ($example.effect) alone"
        }

        write-app Input 'let _ = read_byte()'
        let api = open --raw src/api.blood | str replace '"app_read"' '"user_call"'
        ^chmod u+w src/api.blood
        $api | save -f src/api.blood
        expect-rejection 'ffi.symbols does not admit C symbol user_call' build kernel.app.start "--target" linux-arm64 "--emit" ir "-o" app-ir
        print 'Rejected unlisted FFI symbol'
    }
}
