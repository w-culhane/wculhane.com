{
  description = "Personal website for William Culhane (wculhane.com)";

  inputs = {
    self.submodules = true;
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
  };

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];

      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});

      siteBaseUrl = "https://wculhane.com";
      siteTitle = "William Culhane";

      requiredDocs = [
        "doc/resume.pdf"
        "doc/courses_grad.pdf"
        "doc/courses_grad.svg"
        "doc/courses_undergrad.pdf"
        "doc/courses_undergrad.svg"
      ];
    in
    {
      packages = forAllSystems (
        pkgs:
        let
          pythonEnv = pkgs.python3.withPackages (ps: [
            ps.markdown-it-py
            ps.mdit-py-plugins
          ]);

          site =
            pkgs.runCommand "wculhane-site"
              {
                nativeBuildInputs = [ pythonEnv ];
              }
              ''
                python3 ${./scripts/build.py} build \
                  --src ${pkgs.lib.cleanSource ./src} \
                  --template ${./templates/base.html} \
                  --dst "$out" \
                  --base-url "${siteBaseUrl}" \
                  --site-title "${siteTitle}"
              '';
        in
        {
          inherit site;
          default = site;
        }
      );

      checks = forAllSystems (
        pkgs:
        let
          pythonEnv = pkgs.python3.withPackages (ps: [
            ps.markdown-it-py
            ps.mdit-py-plugins
          ]);

          requireFlags = pkgs.lib.concatMapStringsSep " " (
            f: "--require-file ${pkgs.lib.escapeShellArg f}"
          ) requiredDocs;
        in
        {
          site =
            pkgs.runCommand "wculhane-site-check"
              {
                nativeBuildInputs = [ pythonEnv ];
              }
              ''
                python3 ${./scripts/build.py} check \
                  --dst ${self.packages.${pkgs.stdenv.hostPlatform.system}.site} \
                  --base-url "${siteBaseUrl}" \
                  ${requireFlags}
                touch "$out"
              '';
        }
      );

      apps = forAllSystems (
        pkgs:
        let
          pythonEnv = pkgs.python3.withPackages (ps: [
            ps.markdown-it-py
            ps.mdit-py-plugins
          ]);

          serve = pkgs.writeShellApplication {
            name = "serve-site";
            runtimeInputs = [ pythonEnv ];
            text = ''
              exec python3 ${./scripts/build.py} serve \
                --base-url "${siteBaseUrl}" \
                --site-title "${siteTitle}" \
                "$@"
            '';
          };
        in
        {
          serve = {
            type = "app";
            program = pkgs.lib.getExe serve;
            meta.description = "Run a local live-reload preview server for wculhane.com";
          };
          default = self.apps.${pkgs.stdenv.hostPlatform.system}.serve;
        }
      );

      devShells = forAllSystems (
        pkgs:
        let
          pythonEnv = pkgs.python3.withPackages (ps: [
            ps.markdown-it-py
            ps.mdit-py-plugins
          ]);
        in
        {
          default = pkgs.mkShell {
            packages = [
              pythonEnv
              pkgs.nixfmt
            ];
          };
        }
      );

      formatter = forAllSystems (pkgs: pkgs.nixfmt);
    };
}
