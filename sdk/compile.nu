export def compile-image [name: string, entry: string] {
    $env.BLOOD_CPU = 'generic'
    let ir = $"build/($name)-ir"
    ^blood build $entry --target linux-arm64 --emit ir -o $ir

    # The entry module supplies trap site names. Section GC drops its hosted main.
    let shards = glob $"($ir)/*-shard_[0-9]*.ll" | sort
    let entries = glob $"($ir)/*-entry.ll" | sort
    if ($shards | is-empty) or ($entries | is-empty) {
        error make {msg: $"Missing IR shards or entry module in ($ir)"}
    }
    let objects = $shards | append $entries | each {|module|
        let object = $module | path parse | update extension o | path join
        ^clang --target=aarch64-none-elf -O2 -ffreestanding -mstrict-align -mgeneral-regs-only -Wno-override-module -ffunction-sections -fdata-sections -c $module -o $object
        $object
    }
    ^ld.lld -r ...$objects -o $"build/($name).o"
}
