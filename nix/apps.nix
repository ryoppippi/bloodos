{ lib, ... }:
{
  perSystem =
    {
      pkgs,
      config,
      builder,
      guest,
      deps,
      sdkSource,
      tools,
      source,
      runner,
      setup,
      ...
    }:
    let
      inherit (config.packages) bloodos web machine;
      metal = pkgs.runCommand "bloodos-metal-layer" { } ''
        mkdir -p "$out/build"
        cp -R ${
          source [
            ../metal/boot.S
            ../metal/start.S
            ../metal/arch.S
            ../metal/task.S
            ../metal/runtime.S
            ../metal/kernel.ld
            ../metal/page.html
            ../cli/qemu.json
            ../web/vm.mjs
            ../web/THIRD_PARTY_NOTICES.txt
            ../LICENSE
          ]
        }/. "$out/"
        ln -s ${machine}/machine.wasm "$out/build/machine.wasm"
      '';
      pages = pkgs.runCommand "bloodos-kernel-pages" { nativeBuildInputs = tools; } ''
        ${setup}
        cp -R ${
          source [
            ../metal/rule110
            ../test/metal/echo
          ]
        }/. .
        mkdir -p "$out"
        ${builder} metal-package ${metal} metal/rule110 -o "$out/rule110.html"
        ${builder} metal-package ${metal} test/metal/echo -o "$out/echo.html"
      '';
      darwin = pkgs.stdenv.hostPlatform.isDarwin;
      opener = if darwin then "/usr/bin/open" else "${pkgs.xdg-utils}/bin/xdg-open";
      launch =
        name: description: flags:
        let
          wrapper = pkgs.runCommand "bloodos-${name}" { nativeBuildInputs = [ pkgs.makeBinaryWrapper ]; } ''
            makeBinaryWrapper ${builder} "$out" ${flags}
          '';
        in
        {
          type = "app";
          program = "${wrapper}";
          meta.description = description;
        };
      suite = pkgs.runCommand "bloodos-browser-tests" { } ''
        mkdir -p "$out"
        cp -R ${
          source [
            ../test/browser-engine.cjs
            ../test/browser.cjs
            ../test/browser-lab.cjs
            ../test/kernel-page.cjs
            ../test/lab.mjs
            ../test/http-bridge.mjs
          ]
        }/test "$out/test"
        ln -s ${runner}/cli "$out/cli"
        ln -s ${runner}/build "$out/build"
        ln -s ${pages} "$out/pages"
      '';
      chrome =
        if darwin then
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        else
          lib.getExe pkgs.chromium;
      extraEngine = if darwin then "webkit" else "firefox";
      extraBrowser = pkgs.playwright-driver.selectBrowsers {
        withChromium = false;
        withChromiumHeadlessShell = false;
        withFfmpeg = false;
        withWebkit = extraEngine == "webkit";
        withFirefox = extraEngine == "firefox";
      };
      browser =
        engine: mode: name: desc:
        launch name desc (
          lib.escapeShellArgs (
            [
              "--add-flags"
              "browser-suite ${suite} ${lib.getExe bloodos} ${engine} ${mode}"
              "--prefix"
              "PATH"
              ":"
              "${pkgs.nodejs_24}/bin"
              "--set"
              "PLAYWRIGHT_CORE"
              "${pkgs.playwright-driver}"
            ]
            ++ lib.optionals (!darwin) [
              "--set"
              "FONTCONFIG_FILE"
              (pkgs.makeFontsConf { fontDirectories = [ pkgs.dejavu_fonts ]; })
            ]
            ++ (
              if engine == "chromium" then
                [
                  "--set-default"
                  "CHROME"
                  chrome
                ]
              else
                [
                  "--set"
                  "PLAYWRIGHT_BROWSERS_PATH"
                  "${extraBrowser}"
                ]
            )
          )
        );
    in
    {
      apps = {
        web =
          launch "web" "Open the offline console"
            ''--add-flags "open-page ${web}/bloodos.html ${opener}"'';
        metal = launch "metal" "Build a Blood package as a kernel and boot it" ''
          --add-flags "metal-package ${metal}" \
          --prefix PATH : ${lib.makeBinPath (tools ++ [ pkgs.qemu ])}
        '';
        verify = launch "verify" "Run the Blood models and compiler rejection tests" ''
          --add-flags "verify-package ${guest}/guest ${sdkSource}/sdk ${deps}" \
          --prefix PATH : ${lib.makeBinPath (tools ++ [ pkgs.stdenv.cc ])}
        '';
        test-browser = browser "chromium" "offline" "test-browser" "Exercise the offline console in Chrome";
        test-lab =
          browser "chromium" "lab" "test-lab"
            "Test the loopback servers and compile a Blood app in Chrome";
        "test-${extraEngine}" =
          browser extraEngine "both" "test-${extraEngine}"
            "Test the console and lab in ${extraEngine}";
      };
    };
}
