{ lib, ... }:
{
  perSystem =
    {
      pkgs,
      source,
      hostSource,
      tools,
      guestSetup,
      guest,
      setup,
      ...
    }:
    let
      host =
        pkgs.runCommand "bloodos-tools"
          {
            nativeBuildInputs = tools ++ [ pkgs.stdenv.cc ];
            meta.mainProgram = "bloodos-tools";
          }
          ''
            ${setup}
            cp -R ${hostSource}/. .
            mkdir -p "$out/bin"
            blood build bloodos.main --release -o "$out/bin/bloodos-tools"
          '';
      builder = lib.getExe host;
      image = pkgs.runCommand "bloodos-image" { nativeBuildInputs = tools; } ''
        ${guestSetup}
        cp -R ${guest}/. .
        ${builder} image
        mkdir -p "$out"
        cp build/kernel.elf build/user.elf "$out/"
      '';
      witness =
        pkgs.runCommand "bloodos-witness"
          {
            nativeBuildInputs = tools ++ [ pkgs.stdenv.cc ];
          }
          ''
            ${guestSetup}
            cp -R ${guest}/. .
            ${builder} build-witness
            mkdir -p "$out"
            cp build/append-bug.elf "$out/"
          '';
      sdkSource = source [
        ../sdk/api.blood
        ../sdk/package.blood
        ../sdk/start.S
        ../sdk/app.ld
        ../runtime.S
        ../guest/src/abi.blood
      ];
      sdk = pkgs.runCommand "bloodos-sdk" { } ''
        mkdir -p "$out"
        cp -R ${sdkSource}/. ${hostSource}/. "$out/"
      '';
      examples = [
        ../examples/hello.blood
        ../examples/upper.blood
        ../examples/http.blood
        ../examples/mandelbrot.blood
      ];
      exampleSources = source examples;
      buildExample = file: {
        name = lib.removeSuffix ".blood" (baseNameOf file) + ".elf";
        path = pkgs.runCommand "bloodos-${baseNameOf file}-elf" { nativeBuildInputs = tools; } ''
          ${setup}
          cp -R ${sdkSource}/. .
          ${builder} sdk ${file} output.elf
          cp output.elf "$out"
        '';
      };
      samples = pkgs.linkFarm "bloodos-apps" (map buildExample examples);
      wasm =
        name: path:
        pkgs.runCommand "bloodos-${name}" { nativeBuildInputs = tools; } ''
          ${setup}
          cp -R ${path} ${name}
          ${builder} ${name}
          mkdir -p "$out"
          cp build/${name}.wasm "$out/"
        '';
      machine = wasm "machine" ../machine;
      frontend = wasm "frontend" ../frontend;
      web = pkgs.runCommand "bloodos-web" { } ''
        cp ${../LICENSE} LICENSE
        cp -R ${../web} web
        cp -R ${exampleSources}/examples examples
        mkdir -p build "$out"
        cp ${samples}/*.elf ${image}/kernel.elf ${witness}/append-bug.elf build/
        cp ${machine}/machine.wasm ${frontend}/frontend.wasm build/
        ${builder} pack
        cp build/bloodos.html "$out/"
      '';
      runner = pkgs.runCommand "bloodos-runner" { } ''
        mkdir -p "$out/build"
        cp -R ${
          source [
            ../cli
            ../web/boot.mjs
            ../web/frontend.mjs
            ../web/vm.mjs
          ]
        }/. "$out/"
        cp -R ${sdk}/. "$out/"
        ln -s ${image}/kernel.elf "$out/build/kernel.elf"
        ln -s ${witness}/append-bug.elf "$out/build/append-bug.elf"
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
            cp ${../LICENSE} bloodos/LICENSE
            cp ${../web/THIRD_PARTY_NOTICES.txt} bloodos/web/THIRD_PARTY_NOTICES.txt
            cp ${../QUICKSTART.md} bloodos/README.md
            cp ${../sdk/README.md} bloodos/sdk/README.md
            cp bloodos/build/bloodos.html "$out/"
            (cd bloodos && find . -type f -print0 | sort -z | xargs -0 sha256sum) > manifest
            mv manifest bloodos/SHA256SUMS
            find bloodos -type f -exec chmod 644 {} +
            find bloodos -type f -exec touch -t 198001010000.00 {} +
            find bloodos -type f | sort | zip -X -9 -q "$out/bloodos.zip" -@
            (cd "$out" && sha256sum bloodos.html bloodos.zip > SHA256SUMS)
          '';

      bloodos =
        pkgs.runCommand "bloodos"
          {
            nativeBuildInputs = [ pkgs.makeBinaryWrapper ];
            meta.mainProgram = "bloodos";
          }
          ''
            mkdir -p "$out/bin"
            makeBinaryWrapper ${lib.getExe pkgs.nodejs_24} "$out/bin/bloodos" \
              --add-flags "${runner}/cli/main.mjs" \
              --set BLOODOS_BUILDER ${builder} \
              --prefix PATH : ${lib.makeBinPath (tools ++ [ pkgs.qemu ])}
          '';
    in
    {
      _module.args = { inherit runner builder sdkSource; };
      packages = {
        inherit
          bloodos
          host
          image
          witness
          samples
          machine
          frontend
          sdk
          web
          release
          ;
        default = pkgs.symlinkJoin {
          name = "bloodos";
          paths = [
            bloodos
            release
            image
            machine
            frontend
            samples
          ];
          meta.mainProgram = "bloodos";
        };
      };
      apps.default = {
        type = "app";
        program = lib.getExe bloodos;
        meta.description = "Boot an isolated BloodOS guest";
      };
    };
}
