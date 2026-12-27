use ../test/probes.nu

def main [] {
    let kernel = 'ffab10cd4b0a2b11d79d1da31dfa26195c7cc787'
    let reference = 'd655f49e09859b4246736573cdf15acc4084fe34'
    let work = mktemp --directory --tmpdir bloodos-comparison.XXXXXXXX
    try {
        let old = $work | path join reference
        let first = $work | path join kernel
        mkdir $old $first build/comparison
        ^git archive $reference | ^tar -xf - -C $old
        ^git archive $kernel | ^tar -xf - -C $first
        probes
        ^nix develop $"path:($old)" --command $nu.current-exe --no-config-file comparison/baseline.nu $old $first
        ^node comparison/cpu.mjs $old
    } finally {
        rm --recursive --force $work
    }
}
