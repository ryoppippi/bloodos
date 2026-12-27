{
  perSystem =
    {
      pkgs,
      llvm,
      developmentTools,
      packageCache,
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
        shellHook = packageCache + ''
          export PATH="${llvm.clang-unwrapped}/bin:$PATH"
        '';
      };
    };
}
