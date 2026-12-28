{
  description = "BloodOS, a small ARM64 kernel and serial shell written in Blood";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  inputs.blood-nix = {
    url = "github:polyvariant/blood-nix/25ef8596019102b25468bd9ae252f33a258ac5b1";
    inputs.nixpkgs.follows = "nixpkgs";
  };

  inputs.flake-parts = {
    url = "github:hercules-ci/flake-parts";
    inputs.nixpkgs-lib.follows = "nixpkgs";
  };

  outputs =
    inputs@{ flake-parts, ... }:
    flake-parts.lib.mkFlake { inherit inputs; } {
      imports = [
        ./nix/system.nix
        ./nix/packages.nix
        ./nix/apps.nix
        ./nix/checks.nix
        ./nix/dev-shell.nix
      ];
      flake.templates.default = {
        path = ./metal/hello;
        description = "A kernel in Blood that boots without an operating system";
      };
    };
}
