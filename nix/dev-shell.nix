{
  perSystem =
    {
      pkgs,
      llvm,
      developmentTools,
      ...
    }:
    {
      devShells.default = pkgs.mkShellNoCC {
        packages = developmentTools ++ [
          pkgs.just
          pkgs.nixfmt
          pkgs.lean4
          pkgs.unzip
        ];
        shellHook = ''
          export PATH="${llvm.clang-unwrapped}/bin:$PATH"
        '';
      };
    };
}
