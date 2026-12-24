{
  description = "Personal website for William Culhane (wculhane.com)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

    courses-flowchart = {
      url = "github:w-culhane/courses-flowchart/tonic";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    resume = {
      url = "git+ssh://git@github.com/w-culhane/resume.git?submodules=1";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    # The RTL of the CNN accelerator, which the build simulates.
    coursework = {
      url = "git+ssh://git@github.com/w-culhane/work-sem-1-fall.git?shallow=1";
      flake = false;
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      courses-flowchart,
      resume,
      coursework,
    }:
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

      requiredFiles = [
        "courses/index.html"
        "courses.html"
        "doc/resume.pdf"
        "doc/courses_grad.pdf"
        "doc/courses_grad.svg"
        "doc/courses_undergrad.pdf"
        "doc/courses_undergrad.svg"
        "fonts/iosevka-curly-slab-regular.woff2"
        "fonts/iosevka-curly-slab-bold.woff2"
        "projects/cnn-accelerator/cnn-steps.json"
        "projects/cnn-accelerator/cnn-colors.js"
        "projects/cnn-accelerator/cnn-files.js"
        "projects/cnn-accelerator/nangate-license.txt"
      ];

      docsFor =
        pkgs:
        pkgs.symlinkJoin {
          name = "wculhane-docs";
          paths = [
            courses-flowchart.packages.${pkgs.stdenv.hostPlatform.system}.default
            resume.packages.${pkgs.stdenv.hostPlatform.system}.default
          ];
        };

      fontsFor =
        pkgs:
        let
          iosevka = pkgs.iosevka-bin.override { variant = "CurlySlab"; };
          subsetEnv = pkgs.python3.withPackages (ps: [
            ps.fonttools
            ps.brotli
          ]);
        in
        pkgs.runCommand "wculhane-fonts"
          {
            nativeBuildInputs = [ subsetEnv ];
          }
          ''
            mkdir -p "$out"
            for weight in Regular Bold; do
              pyftsubset "${iosevka}/share/fonts/truetype/IosevkaCurlySlab-$weight.ttc" \
                --font-number=0 \
                --unicodes="U+0020-007E,U+00A0-00FF,U+2013-2014,U+2018-2019,U+201C-201D,U+2026,U+2039-203A,U+2192,U+2212" \
                --flavor=woff2 \
                --output-file="$out/iosevka-curly-slab-''${weight,,}.woff2"
            done
          '';

      simulationFor =
        pkgs:
        pkgs.runCommandCC "wculhane-cnn-simulation"
          {
            nativeBuildInputs = [
              pkgs.python3
              pkgs.verilator
              pkgs.imagemagick
            ];
          }
          ''
            python3 ${
              pkgs.lib.fileset.toSource {
                root = ./src/projects/cnn-accelerator/_simulation;
                fileset = pkgs.lib.fileset.unions [
                  ./src/projects/cnn-accelerator/_simulation/simulate.py
                  ./src/projects/cnn-accelerator/_simulation/tb.sv
                ];
              }
            }/simulate.py ${coursework}/asic_fpga/project/srcs ${./src/projects/cnn-accelerator/cnn-input-full.webp} "$out"
          '';

      # The directory that has the sitegen package
      generator = nixpkgs.lib.fileset.toSource {
        root = ./.;
        fileset = nixpkgs.lib.fileset.fileFilter (f: f.hasExt "py") ./sitegen;
      };

      tests = nixpkgs.lib.fileset.toSource {
        root = ./.;
        fileset = nixpkgs.lib.fileset.unions [
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "py") ./tests)
          ./templates
          ./src/projects/cnn-accelerator/_figures
          ./src/projects/cnn-accelerator/nangate-license.txt
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "py") ./src/projects/cnn-accelerator/_simulation)
        ];
      };

      jsSources = nixpkgs.lib.fileset.toSource {
        root = ./.;
        fileset = nixpkgs.lib.fileset.unions [
          ./biome.json
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "js") ./src)
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "mjs") ./tests)
        ];
      };

      jsTestSources = nixpkgs.lib.fileset.toSource {
        root = ./.;
        fileset = nixpkgs.lib.fileset.unions [
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "mjs") ./tests)
          ./src/js/dom.js
          ./src/js/viewer.js
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "js") ./src/projects/cnn-accelerator)
          ./src/projects/cnn-accelerator/_figures/meta.json
          ./src/projects/cnn-accelerator/_figures/cells.json
          ./src/projects/cnn-accelerator/_figures/adders.json
          ./src/projects/cnn-accelerator/_figures/states.json
          ./src/projects/cnn-accelerator/_figures/rtl/layout.json
          ./src/projects/cnn-accelerator/_figures/rtl/gates.bin
          ./src/projects/cnn-accelerator/_figures/rtl/convolver-stages.svg
          ./src/projects/cnn-accelerator/_figures/rtl/state-machines.html
          ./src/projects/cnn-accelerator/_figures/hls/layout.json
          ./src/projects/cnn-accelerator/_figures/hls/gates.bin
          ./src/projects/cnn-accelerator/_figures/hls/convolver-stages.svg
          ./src/projects/cnn-accelerator/_figures/hls/state-machine.html
        ];
      };

      pySources = nixpkgs.lib.fileset.toSource {
        root = ./.;
        fileset = nixpkgs.lib.fileset.unions [
          ./ruff.toml
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "py") ./sitegen)
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "py") ./tests)
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "py") ./src)
        ];
      };

      pythonEnvFor =
        pkgs:
        pkgs.python3.withPackages (ps: [
          ps.brotli
          ps.fonttools
          ps.jinja2
          ps.markdown-it-py
          ps.mdit-py-plugins
          ps.numpy
          ps.pillow
        ]);
    in
    {
      packages = forAllSystems (
        pkgs:
        let
          pythonEnv = pythonEnvFor pkgs;
          docs = docsFor pkgs;
          fonts = fontsFor pkgs;
          simulation = simulationFor pkgs;

          site =
            pkgs.runCommand "wculhane-site"
              {
                nativeBuildInputs = [ pythonEnv ];
              }
              ''
                PYTHONPATH=${generator} python3 -m sitegen build \
                  --src ${pkgs.lib.cleanSource ./src} \
                  --doc-dir ${docs} \
                  --font-dir ${fonts} \
                  --input sim=${simulation} \
                  --template-dir ${./templates} \
                  --dst "$out" \
                  --base-url "${siteBaseUrl}" \
                  --site-title "${siteTitle}"
              '';
        in
        {
          inherit
            site
            docs
            fonts
            simulation
            ;
          default = site;
        }
      );

      checks = forAllSystems (
        pkgs:
        let
          pythonEnv = pythonEnvFor pkgs;

          requireFlags = pkgs.lib.concatMapStringsSep " " (
            f: "--require-file ${pkgs.lib.escapeShellArg f}"
          ) requiredFiles;
        in
        {
          site =
            pkgs.runCommand "wculhane-site-check"
              {
                nativeBuildInputs = [ pythonEnv ];
              }
              ''
                PYTHONPATH=${generator} python3 -m sitegen check \
                  --dst ${self.packages.${pkgs.stdenv.hostPlatform.system}.site} \
                  --base-url "${siteBaseUrl}" \
                  ${requireFlags}
                touch "$out"
              '';

          unit =
            pkgs.runCommand "wculhane-sitegen-unit-tests"
              {
                nativeBuildInputs = [ pythonEnv ];
              }
              ''
                PYTHONPATH=${generator} python3 -m unittest discover -s ${tests}/tests -v
                touch "$out"
              '';

          js =
            pkgs.runCommand "wculhane-js-lint"
              {
                nativeBuildInputs = [ pkgs.biome ];
              }
              ''
                cd ${jsSources}
                HOME="$TMPDIR" biome lint --error-on-warnings .
                touch "$out"
              '';

          js-unit =
            pkgs.runCommand "wculhane-js-unit-tests"
              {
                nativeBuildInputs = [ pkgs.nodejs ];
              }
              ''
                cd ${jsTestSources}
                node --import ./tests/js_loader.mjs --test tests/test_*.mjs
                touch "$out"
              '';

          py =
            pkgs.runCommand "wculhane-py-lint"
              {
                nativeBuildInputs = [ pkgs.ruff ];
              }
              ''
                cd ${pySources}
                HOME="$TMPDIR" ruff check --no-cache .
                touch "$out"
              '';
        }
      );

      apps = forAllSystems (
        pkgs:
        let
          pythonEnv = pythonEnvFor pkgs;
          docs = docsFor pkgs;
          fonts = fontsFor pkgs;
          simulation = simulationFor pkgs;

          serve = pkgs.writeShellApplication {
            name = "serve-site";
            runtimeInputs = [ pythonEnv ];
            text = ''
              exec python3 -m sitegen serve \
                --doc-dir ${docs} \
                --font-dir ${fonts} \
                --input sim=${simulation} \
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
          pythonEnv = pythonEnvFor pkgs;
        in
        {
          default = pkgs.mkShell {
            packages = [
              pythonEnv
              pkgs.biome
              pkgs.nixfmt
              pkgs.nodejs
              pkgs.ruff
            ];
          };
        }
      );

      formatter = forAllSystems (pkgs: pkgs.nixfmt);
    };
}
