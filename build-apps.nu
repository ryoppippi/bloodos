def main [] {
    mkdir build
    for name in [hello upper http mandelbrot] {
        ^$nu.current-exe --no-config-file sdk/build.nu $"examples/($name).blood" $"build/($name).elf"
    }
}
