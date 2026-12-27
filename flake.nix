{
  description = "BloodOS, a small ARM64 kernel and serial shell written in Blood";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  inputs.blood-nix = {
    url = "github:polyvariant/blood-nix/25ef8596019102b25468bd9ae252f33a258ac5b1";
    inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs =
    {
      nixpkgs,
      blood-nix,
      ...
    }:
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
        ./build.nu
        ./sdk/compile.nu
        ./kernel.ld
        ./user.ld
        ./package.blood
        ./package.lock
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
          pkgs = nixpkgs.legacyPackages.${system}.extend blood-nix.overlays.default;
          blood = pkgs.blood.override { inherit sources; };
          deps = (pkgs.fetchBloodDeps.override { inherit blood; }) {
            pname = "bloodos";
            version = sources.version;
            src = source [
              ./package.blood
              ./package.lock
            ];
            hash = "sha256-1E2/Vd8j0gfSMB9qIvi2M+8BcGMmX9zJRN7aEucDCho=";
          };
          guestSetup = setup + ''
            # Blood checks that the cache belongs to the current build user.
            export BLOOD_PKG_CACHE="$TMPDIR/packages" BLOOD_OFFLINE=1
            cp -R ${deps} "$BLOOD_PKG_CACHE"
            chmod -R u+w "$BLOOD_PKG_CACHE"
          '';
          llvm = pkgs.llvmPackages_21;
          tools = [
            blood
            llvm.clang-unwrapped
            llvm.lld
            llvm.llvm
            pkgs.coreutils
            pkgs.nushell
            pkgs.gawk
          ];
          guestTools = tools ++ [
            pkgs.qemu
            pkgs.stdenv.cc
          ];
          developmentTools = guestTools ++ [
            pkgs.nodejs_24
          ];
          image = pkgs.runCommand "bloodos-image" { nativeBuildInputs = tools; } ''
            ${guestSetup}
            cp -R ${guest}/. .
            nu --no-config-file build.nu
            mkdir -p "$out"
            cp build/kernel.elf build/user.elf "$out/"
          '';
          sdk = source [
            ./sdk/api.blood
            ./sdk/package.blood
            ./sdk/start.S
            ./sdk/app.ld
            ./sdk/build.nu
            ./sdk/compile.nu
            ./sdk/link.nu
            ./runtime.S
            ./src/abi.blood
          ];
          examples = [
            ./examples/hello.blood
            ./examples/upper.blood
            ./examples/http.blood
            ./examples/mandelbrot.blood
          ];
          exampleSources = source examples;
          buildExample = file: {
            name = lib.removeSuffix ".blood" (baseNameOf file) + ".elf";
            path = pkgs.runCommand "bloodos-${baseNameOf file}-elf" { nativeBuildInputs = tools; } ''
              ${setup}
              nu --no-config-file ${sdk}/sdk/build.nu ${file} "$out"
            '';
          };
          samples = pkgs.linkFarm "bloodos-apps" (map buildExample examples);
          machine = pkgs.runCommand "bloodos-machine" { nativeBuildInputs = tools; } ''
            ${setup}
            cp -R ${./machine} machine
            nu --no-config-file machine/build.nu
            mkdir -p "$out"
            cp build/machine.wasm "$out/"
          '';
          frontend = pkgs.runCommand "bloodos-frontend" { nativeBuildInputs = tools; } ''
            ${setup}
            cp -R ${./frontend} frontend
            mkdir -p "$out"
            (cd frontend && blood build frontend.main --target wasm32-unknown-unknown --emit cdylib --release -o "$out/frontend.wasm")
          '';
          web = pkgs.runCommand "bloodos-web" { nativeBuildInputs = [ pkgs.nodejs_24 ]; } ''
            cp ${./LICENSE} LICENSE
            cp -R ${./web} web
            cp -R ${exampleSources}/examples examples
            mkdir -p build "$out"
            cp ${samples}/*.elf ${image}/kernel.elf ${machine}/machine.wasm ${frontend}/frontend.wasm build/
            node web/pack.mjs
            cp build/bloodos.html "$out/"
          '';
          openWeb = pkgs.writeShellScript "bloodos-web" ''
            file=${web}/bloodos.html
            if [ "''${1-}" = "--path" ]; then
              printf '%s\n' "$file"
              exit 0
            fi
            exec ${
              if pkgs.stdenv.hostPlatform.isDarwin then "/usr/bin/open" else "${pkgs.xdg-utils}/bin/xdg-open"
            } "$file"
          '';
          browserTests = source [
            ./test/browser-engine.cjs
            ./test/browser.cjs
            ./test/browser-lab.cjs
          ];
          browserEnv = ''
            ${lib.optionalString pkgs.stdenv.hostPlatform.isLinux ''
              export FONTCONFIG_FILE=${pkgs.makeFontsConf { fontDirectories = [ pkgs.dejavu_fonts ]; }}
            ''}
            export PLAYWRIGHT_CORE=${pkgs.playwright-driver}
          '';
          chromeEnv = browserEnv + ''
            export CHROME="''${CHROME:-${
              if pkgs.stdenv.hostPlatform.isDarwin then
                "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
              else
                lib.getExe pkgs.chromium
            }}"
          '';
          browserTest = pkgs.writeShellScript "bloodos-test-browser" ''
            ${chromeEnv}
            exec ${lib.getExe pkgs.nodejs_24} ${browserTests}/test/browser.cjs ${web}/bloodos.html
          '';
          loopbackTests = pkgs.runCommand "bloodos-loopback-tests" { } ''
            mkdir -p "$out/test"
            cp ${./test/lab.mjs} "$out/test/lab.mjs"
            cp ${./test/http-bridge.mjs} "$out/test/http-bridge.mjs"
            ln -s ${runner}/cli "$out/cli"
            ln -s ${runner}/build "$out/build"
          '';
          labTest = pkgs.writeShellScript "bloodos-test-lab" ''
            set -eu
            ${chromeEnv}
            (cd ${loopbackTests} && ${lib.getExe pkgs.nodejs_24} --test test/*.mjs)
            exec ${lib.getExe pkgs.nodejs_24} ${browserTests}/test/browser-lab.cjs ${lib.getExe launch}
          '';
          extraEngine = if pkgs.stdenv.hostPlatform.isDarwin then "webkit" else "firefox";
          extraBrowser = pkgs.playwright-driver.selectBrowsers {
            withChromium = false;
            withChromiumHeadlessShell = false;
            withFfmpeg = false;
            withWebkit = extraEngine == "webkit";
            withFirefox = extraEngine == "firefox";
          };
          extraTest = pkgs.writeShellScript "bloodos-test-${extraEngine}" ''
            set -eu
            ${browserEnv}
            export PLAYWRIGHT_BROWSERS_PATH=${extraBrowser}
            ${lib.getExe pkgs.nodejs_24} ${browserTests}/test/browser.cjs ${web}/bloodos.html ${extraEngine}
            exec ${lib.getExe pkgs.nodejs_24} ${browserTests}/test/browser-lab.cjs ${lib.getExe launch} ${extraEngine}
          '';
          runner = pkgs.runCommand "bloodos-runner" { } ''
            mkdir -p "$out/build"
            cp -R ${
              source [
                ./cli
                ./web/boot.mjs
                ./web/frontend.mjs
                ./web/vm.mjs
              ]
            }/. "$out/"
            cp -R ${sdk}/{sdk,src,runtime.S} "$out/"
            ln -s ${image}/kernel.elf "$out/build/kernel.elf"
            ln -s ${machine}/machine.wasm "$out/build/machine.wasm"
            ln -s ${frontend}/frontend.wasm "$out/build/frontend.wasm"
            ln -s ${samples}/http.elf "$out/build/http.elf"
            ln -s ${samples}/mandelbrot.elf "$out/build/mandelbrot.elf"
            ln -s ${web}/bloodos.html "$out/build/bloodos.html"
          '';
          release =
            pkgs.runCommand "bloodos-release"
              {
                nativeBuildInputs = [ pkgs.zip ];
                allowedReferences = [ ];
              }
              ''
                export TZ=UTC LC_ALL=C
                mkdir "$out"
                cp -RL ${runner} bloodos
                chmod -R u+w bloodos
                cp ${samples}/{hello,upper}.elf bloodos/build/
                cp -R ${exampleSources}/examples bloodos/
                cp ${./LICENSE} bloodos/LICENSE
                cp ${./web/THIRD_PARTY_NOTICES.txt} bloodos/web/THIRD_PARTY_NOTICES.txt
                cp ${./QUICKSTART.md} bloodos/README.md
                cp ${./sdk/README.md} bloodos/sdk/README.md
                cp bloodos/build/bloodos.html "$out/"
                (cd bloodos && find . -type f -print0 | sort -z | xargs -0 sha256sum) > manifest
                mv manifest bloodos/SHA256SUMS
                find bloodos -type f -exec chmod 644 {} +
                find bloodos -type f -exec touch -t 198001010000.00 {} +
                find bloodos -type f | sort | zip -X -9 -q "$out/bloodos.zip" -@
                (cd "$out" && sha256sum bloodos.html bloodos.zip > SHA256SUMS)
              '';
          verify = pkgs.writeShellApplication {
            name = "bloodos-verify";
            runtimeInputs = tools ++ [
              pkgs.stdenv.cc
            ];
            text = ''
              work=$(mktemp -d)
              trap 'rm -rf "$work"' EXIT
              export TMPDIR="$work"
              cd "$work"
              ${guestSetup}
              cp -R ${guest}/. .
              chmod u+w sdk src
              cp ${sdk}/sdk/{api.blood,package.blood} sdk/
              mkdir test
              cp ${./test/verify.nu} test/verify.nu
              cp ${./test/contracts.nu} test/contracts.nu
              cp ${./test/sdk-contracts.nu} test/sdk-contracts.nu
              nu --no-config-file test/verify.nu
            '';
          };
          launch = pkgs.writeShellApplication {
            name = "bloodos";
            runtimeInputs = tools ++ [
              pkgs.qemu
              pkgs.nodejs_24
            ];
            text = ''
              exec node ${runner}/cli/main.mjs "$@"
            '';
          };
        in
        {
          packages = {
            default = launch;
            inherit
              image
              samples
              frontend
              machine
              release
              verify
              web
              ;
            proof =
              pkgs.runCommand "bloodos-supplementary-proofs"
                {
                  nativeBuildInputs = tools ++ [
                    pkgs.lean4
                    pkgs.stdenv.cc
                  ];
                }
                ''
                  ${guestSetup}
                  cp -R ${guest}/. .
                  cp -R ${./proof} proof
                  nu --no-config-file proof/check.nu
                  touch "$out"
                '';
          };
          apps.web = {
            type = "app";
            program = "${openWeb}";
            meta.description = "Open the offline BloodOS console in the default browser";
          };
          apps.test-browser = {
            type = "app";
            program = "${browserTest}";
            meta.description = "Exercise the offline page in a fresh headless Chrome profile";
          };
          apps.test-lab = {
            type = "app";
            program = "${labTest}";
            meta.description = "Check both loopback servers and compile a Blood app in Chrome";
          };
          apps."test-${extraEngine}" = {
            type = "app";
            program = "${extraTest}";
            meta.description = "Check the offline console and local lab in ${extraEngine}";
          };
          devShells.default = pkgs.mkShellNoCC {
            packages = developmentTools;
            shellHook = ''
              export PATH="${llvm.clang-unwrapped}/bin:$PATH"
            '';
          };
          checks.release =
            pkgs.runCommand "bloodos-release-tests"
              {
                nativeBuildInputs = [
                  pkgs.nodejs_24
                  pkgs.qemu
                  pkgs.unzip
                ];
              }
              ''
                node ${./test/release.mjs} ${release}
                touch "$out"
              '';
          checks.verify = pkgs.runCommand "bloodos-verified" { } ''
            ${lib.getExe verify}
            touch "$out"
          '';
          checks.machine =
            pkgs.runCommand "bloodos-machine-tests" { nativeBuildInputs = developmentTools; }
              ''
                ${setup}
                cp -R ${
                  source [
                    ./test
                    ./machine
                    ./web
                    ./sdk/app.ld
                    ./kernel.ld
                    ./runtime.S
                    ./cli/qemu.json
                  ]
                }/. .
                mkdir -p build
                cp ${image}/kernel.elf ${machine}/machine.wasm ${frontend}/frontend.wasm build/
                cp ${samples}/*.elf build/
                cp ${outputs.${system}.checks.guest}/{input.bin,serial.log} build/
                nu --no-config-file test/machine.nu
                test -s ${web}/bloodos.html
                mkdir -p "$out"
                cp build/exceptions.log "$out/"
              '';
          checks.cli = pkgs.runCommand "bloodos-cli-tests" { nativeBuildInputs = developmentTools; } ''
            ${setup}
            cp -R ${runner}/. .
            chmod u+w build
            cp ${samples}/{hello,upper}.elf build/
            cp ${./test/cli.mjs} cli-test.mjs
            cp ${./test/http-app.mjs} http-test.mjs
            node --test cli-test.mjs http-test.mjs
            touch "$out"
          '';
          checks.guest = pkgs.runCommand "bloodos-tests" { nativeBuildInputs = guestTools; } ''
            ${guestSetup}
            cp -R ${guest}/. .
            blood check
            blood lint
            blood test --engine vm --skip-tag verify
            blood test --engine native --skip-tag verify
            mkdir -p build
            mkdir -p test cli
            cp ${./cli/qemu.json} cli/qemu.json
            cp -R ${source [ ./test/trace.nu ./test/qemu.nu ./test/serial.txt ]}/test/. test/
            cp ${image}/kernel.elf build/
            nu --no-config-file test/qemu.nu
            mkdir -p "$out"
            cp build/input.bin build/serial.log "$out/"
          '';
        }
      );
    in
    {
      packages = eachSystem (system: outputs.${system}.packages);
      apps = eachSystem (system: outputs.${system}.apps);
      devShells = eachSystem (system: outputs.${system}.devShells);
      checks = eachSystem (system: outputs.${system}.checks);
    };
}
