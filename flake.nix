{
  description = "BloodOS ARM64 development tools";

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
    in
    {
      devShells = nixpkgs.lib.genAttrs (builtins.attrNames sources.archives) (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          blood = blood-nix.packages.${system}.blood.override { inherit sources; };
          llvm = pkgs.llvmPackages_21;
        in
        {
          default = pkgs.mkShellNoCC {
            packages = [
              blood
              llvm.clang-unwrapped
              llvm.lld
              llvm.llvm
              pkgs.qemu
              pkgs.coreutils
            ];
          };
        }
      );
    };
}
