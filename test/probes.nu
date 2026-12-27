export def main [] {
    ^llvm-mc -triple=aarch64 -filetype=obj machine/exceptions.S -o build/exceptions.o
    ^ld.lld -T kernel.ld build/exceptions.o -o build/exceptions.elf
    ^llvm-mc -triple=aarch64 -filetype=obj test/pages.S -o build/pages.o
    ^ld.lld -z max-page-size=4096 -T sdk/app.ld build/pages.o -o build/pages.elf
    ^llvm-mc -triple=aarch64 -filetype=obj test/runtime.S -o build/test-runtime.o
    ^llvm-mc -triple=aarch64 -filetype=obj runtime.S -o build/lib-runtime.o
    ^ld.lld -T kernel.ld build/test-runtime.o build/lib-runtime.o -o build/runtime.elf
}
