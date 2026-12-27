{ ... }:
{
  perSystem =
    {
      pkgs,
      source,
      hostSource,
      tools,
      guestTools,
      developmentTools,
      builder,
      runner,
      guest,
      guestSetup,
      setup,
      sdkSource,
      config,
      ...
    }:
    let
      inherit (config.packages)
        release
        image
        witness
        samples
        machine
        frontend
        ;
      verification =
        name: inputs: files:
        pkgs.runCommand "bloodos-${name}"
          {
            nativeBuildInputs = tools ++ [ pkgs.stdenv.cc ] ++ inputs;
          }
          ''
            set -o pipefail
            ${guestSetup}
            cp -R ${guest}/guest guest
            ${files}
            mkdir -p "$out"
            ${builder} ${name} | tee "$out/report.txt"
          '';
      verify = verification "verify" [ ] "cp -R ${sdkSource}/sdk sdk";
      proof = verification "proof" [ pkgs.lean4 ] "cp -R ${../proof} proof";
      guestCheck = pkgs.runCommand "bloodos-guest-tests" { nativeBuildInputs = guestTools; } ''
        ${guestSetup}
        cp -R ${guest}/guest guest
        (
          cd guest
          blood check
          blood lint
          blood test --engine vm --skip-tag verify
          blood test --engine native --skip-tag verify
        )
        mkdir build test cli
        cp ${../cli/qemu.json} cli/qemu.json
        cp ${../test/serial.txt} test/serial.txt
        cp ${image}/kernel.elf build/
        ${builder} test-qemu
        mkdir -p "$out"
        cp build/{input.bin,serial.log} "$out/"
      '';
    in
    {
      packages = { inherit verify proof; };
      checks = {
        inherit verify proof witness;
        guest = guestCheck;
        host = pkgs.runCommand "bloodos-tool-tests" { nativeBuildInputs = tools ++ [ pkgs.stdenv.cc ]; } ''
          ${setup}
          cp -R ${hostSource}/. .
          blood check
          blood lint
          blood test --engine vm
          blood test --engine native
          touch "$out"
        '';
        format =
          pkgs.runCommand "bloodos-format"
            {
              nativeBuildInputs = [
                pkgs.just
                pkgs.nixfmt
                pkgs.nodejs_24
              ];
            }
            ''
              cp -R ${
                source [
                  ../flake.nix
                  ../nix
                  ../justfile
                  ../web
                  ../cli
                  ../test
                  ../comparison/cpu.mjs
                ]
              }/. .
              nixfmt --check flake.nix nix/*.nix
              just --unstable --fmt --check
              for js in web/*.{js,mjs} cli/*.mjs test/*.{cjs,mjs} comparison/*.mjs; do
                node --check "$js"
              done
              touch "$out"
            '';
        release =
          pkgs.runCommand "bloodos-release-tests"
            {
              nativeBuildInputs = [
                pkgs.nodejs_24
                pkgs.qemu
                pkgs.unzip
              ];
            }
            ''
              node ${../test/release.mjs} ${release}
              touch "$out"
            '';
        machine = pkgs.runCommand "bloodos-board-tests" { nativeBuildInputs = developmentTools; } ''
          ${setup}
          cp -R ${
            source [
              ../test
              ../machine
              ../frontend
              ../web
              ../sdk/app.ld
              ../kernel.ld
              ../runtime.S
              ../cli/qemu.json
            ]
          }/. .
          mkdir build
          cp ${image}/kernel.elf ${machine}/machine.wasm ${frontend}/frontend.wasm build/
          cp ${samples}/*.elf build/
          cp ${guestCheck}/{input.bin,serial.log} build/
          ${builder} test-machine
          mkdir -p "$out"
          cp build/exceptions.log "$out/"
        '';
        cli = pkgs.runCommand "bloodos-cli-tests" { nativeBuildInputs = developmentTools; } ''
          ${setup}
          cp -R ${runner}/. .
          chmod u+w build
          cp ${samples}/{hello,upper}.elf build/
          cp ${../test/cli.mjs} cli-test.mjs
          cp ${../test/http-app.mjs} http-test.mjs
          BLOODOS_BUILDER=${builder} node --test cli-test.mjs http-test.mjs
          touch "$out"
        '';
      };
    };
}
