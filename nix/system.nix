{ inputs, lib, ... }:
let
  sources = {
    version = "0.0.24";
    source = "sha256-iLFovwUeOrIohBL1ucCvyhvwCU0q/QbEeVhTmy5f83M=";
    archives = {
      aarch64-darwin = {
        host = "macos-arm64";
        sha256 = "sha256-CSz8CxobR7WeI30Mz0GaDDnMxX4viLNI/qlHSQV0+sc=";
      };
      aarch64-linux = {
        host = "linux-arm64";
        sha256 = "sha256-ZosQD6M60YpuzQaXe/dYwMJOzNzfLqj4E9N9g8f0g9k=";
      };
      x86_64-linux = {
        host = "linux-x86_64";
        sha256 = "sha256-4XqHNlnY77yLdypQ/f2l1MqjSRjwPWm3u8UZAorO2pQ=";
      };
    };
  };
  source =
    files:
    lib.fileset.toSource {
      root = ./..;
      fileset = lib.fileset.unions files;
    };
  guest = source [
    ../guest/src
    ../guest/package.blood
    ../guest/package.lock
    ../guest/blood-lint.json
    ../boot.S
    ../user.S
    ../metal/start.S
    ../metal/arch.S
    ../metal/task.S
    ../metal/runtime.S
    ../metal/kernel.ld
    ../kernel.ld
    ../user.ld
    ../nest
    ../machine/src
  ];
  hostSource = source [
    ../tools
    ../package.blood
  ];
  setup = ''
    export HOME="$TMPDIR/home"
    export BLOOD_CACHE_DIR="$TMPDIR/cache"
    export BLOOD_CPU=generic
    # Several independent Blood derivations can build on the same machine.
    export BLOOD_JOBS=2 BLOOD_THREADS=2
    mkdir -p "$HOME" "$BLOOD_CACHE_DIR" project
    cd project
  '';

in
{
  systems = builtins.attrNames sources.archives;
  perSystem =
    { system, ... }:
    let
      pkgs = inputs.nixpkgs.legacyPackages.${system}.extend inputs.blood-nix.overlays.default;
      blood = (pkgs.blood.override { inherit sources; }).overrideAttrs (prev: {
        # A fresh SDK workspace has no cache. Ship the cross-target standard library
        # proofs with the compiler so builds never share a writable store.
        postFixup = (prev.postFixup or "") + ''
          (
            export HOME="$TMPDIR/home" BLOOD_CACHE_DIR="$TMPDIR/cache"
            export BLOOD_CPU=generic BLOOD_OFFLINE=1 BLOOD_JOBS=2 BLOOD_THREADS=2
            mkdir -p "$HOME" "$BLOOD_CACHE_DIR" "$TMPDIR/probe/src"
            cd "$TMPDIR/probe"
            echo 'Package { name: "probe", src: "src", caps: [] }' > package.blood
            printf 'namespace probe\npub fn main() {}\n' > src/main.blood
            "$out/bin/blood" build probe.main --target linux-arm64 --emit ir -o ir
            if [ -d "$BLOOD_CACHE_DIR/k2-std" ]; then
              cp -R "$BLOOD_CACHE_DIR/k2-std" "$out/libexec/blood/std-store/"
            fi
          )
        '';
      });
      deps = (pkgs.fetchBloodDeps.override { inherit blood; }) {
        pname = "bloodos";
        version = sources.version;
        src = "${
          source [
            ../guest/package.blood
            ../guest/package.lock
          ]
        }/guest";
        hash = "sha256-1E2/Vd8j0gfSMB9qIvi2M+8BcGMmX9zJRN7aEucDCho=";
      };
      # Blood requires a caller-owned cache. Concurrent shells must see a complete copy.
      packageCache = ''
        if [ -z "''${BLOOD_PKG_CACHE:-}" ]; then
          export BLOOD_PKG_CACHE="''${XDG_CACHE_HOME:-$HOME/.cache}/bloodos/${builtins.baseNameOf deps}"
          if [ ! -d "$BLOOD_PKG_CACHE" ]; then
            (
              set -eu
              mkdir -p "''${BLOOD_PKG_CACHE%/*}"
              stage=$(mktemp -d "$BLOOD_PKG_CACHE.XXXXXX")
              trap 'rm -rf "$stage"' EXIT
              cp -R ${deps}/. "$stage"
              chmod -R u+w "$stage"
              ${pkgs.coreutils}/bin/mv -T --update=none "$stage" "$BLOOD_PKG_CACHE"
            )
          fi
        fi
      '';
      guestSetup =
        setup
        + packageCache
        + ''
          export BLOOD_OFFLINE=1
        '';
      llvm = pkgs.llvmPackages_21;
      tools = [
        blood
        llvm.clang-unwrapped
        llvm.lld
        llvm.llvm
        pkgs.coreutils
      ];
      guestTools = tools ++ [
        pkgs.qemu
        pkgs.diffutils
        pkgs.stdenv.cc
      ];
      developmentTools = guestTools ++ [
        pkgs.nodejs_24
      ];

    in
    {
      _module.args = {
        inherit
          pkgs
          source
          hostSource
          guest
          setup
          guestSetup
          packageCache
          deps
          tools
          guestTools
          developmentTools
          llvm
          ;
      };
      packages.blood = blood;
      formatter = pkgs.nixfmt;
    };
}
