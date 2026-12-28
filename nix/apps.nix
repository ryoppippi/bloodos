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
      ...
    }:
    let
      inherit (config.packages) bloodos web;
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
            ../test/lab.mjs
            ../test/http-bridge.mjs
          ]
        }/test "$out/test"
        ln -s ${runner}/cli "$out/cli"
        ln -s ${runner}/build "$out/build"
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
        metal = launch "metal" "Build a Blood package as a kernel and boot it in QEMU" ''
          --add-flags "metal-package ${
            source [
              ../metal/boot.S
              ../metal/start.S
              ../metal/arch.S
              ../metal/task.S
              ../metal/runtime.S
              ../metal/kernel.ld
              ../cli/qemu.json
            ]
          }" \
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
