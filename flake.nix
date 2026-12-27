{
  description = "BloodOS, a small ARM64 kernel and serial shell written in Blood";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  inputs.blood-nix = {
    url = "github:polyvariant/blood-nix/25ef8596019102b25468bd9ae252f33a258ac5b1";
    inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs =
    { nixpkgs, blood-nix, ... }:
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

      inherit (nixpkgs) lib;
      eachSystem = lib.genAttrs (builtins.attrNames sources.archives);
      source =
        files:
        lib.fileset.toSource {
          root = ./.;
          fileset = lib.fileset.unions files;
        };
      guest = source [
        ./src
        ./boot.S
        ./user.S
        ./runtime.S
        ./build.sh
        ./kernel.ld
        ./user.ld
        ./package.blood
        ./blood-lint.json
      ];
      setup = ''
        export HOME="$TMPDIR/home"
        export BLOOD_CACHE_DIR="$TMPDIR/cache"
        export BLOOD_CPU=generic
        mkdir -p "$HOME" "$BLOOD_CACHE_DIR" project
        cd project
      '';
      outputs = eachSystem (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          blood = blood-nix.packages.${system}.blood.override { inherit sources; };
          llvm = pkgs.llvmPackages_21;
          tools = [
            blood
            llvm.clang-unwrapped
            llvm.lld
            llvm.llvm
            pkgs.coreutils
          ];
          image = pkgs.runCommand "bloodos-image" { nativeBuildInputs = tools; } ''
            ${setup}
            cp -R ${guest}/. .
            sh build.sh
            mkdir -p "$out"
            cp build/kernel.elf build/user.elf "$out/"
          '';
          launch = pkgs.writeShellApplication {
            name = "bloodos";
            runtimeInputs = [ pkgs.qemu ];
            text = ''
              exec ${pkgs.runtimeShell} ${./qemu.sh} ${image}/kernel.elf
            '';
          };
        in
        {
          packages = {
            default = launch;
            inherit image;
          };
          devShells.default = pkgs.mkShellNoCC { packages = tools ++ [ pkgs.qemu ]; };
          checks.guest =
            pkgs.runCommand "bloodos-tests"
              {
                nativeBuildInputs = tools ++ [
                  pkgs.qemu
                  pkgs.stdenv.cc
                ];
              }
              ''
                ${setup}
                cp -R ${guest}/. .
                blood check
                blood lint
                blood test --engine vm
                blood test --engine native
                mkdir -p build
                cp ${./qemu.sh} qemu.sh
                cp ${image}/kernel.elf build/
                sh ${./test/qemu.sh}
                mkdir -p "$out"
                cp build/serial.log "$out/"
              '';
        }
      );
    in
    {
      packages = eachSystem (system: outputs.${system}.packages);
      devShells = eachSystem (system: outputs.${system}.devShells);
      checks = eachSystem (system: outputs.${system}.checks);
    };
}
