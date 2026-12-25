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

    # The RTL of the CNN accelerator, which the build simulates, and its layouts
    coursework = {
      url = "git+ssh://git@github.com/w-culhane/work-sem-1-fall.git?shallow=1";
      flake = false;
    };

    # The SRAMs' layouts, netlists, and simulated waveforms
    vlsi-project = {
      url = "git+ssh://git@github.com/w-culhane/vlsi_project.git?shallow=1";
      flake = false;
    };

    # The HLS version of the CNN accelerator, with traces of its simulations
    hls-coursework = {
      url = "git+ssh://git@github.com/w-culhane/work-sem-3-fall.git?shallow=1";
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
      vlsi-project,
      hls-coursework,
    }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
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
        "projects/cnn-accelerator/cnn-chip-3d-1x.webp"
        "projects/cnn-accelerator/cnn-chip-3d-2x.webp"
        "projects/cnn-accelerator/cnn-chip-3d-phone.webp"
        "projects/cnn-accelerator/nangate-license.txt"
        "projects/sram/sram-3d-1x.webp"
        "projects/sram/sram-3d-2x.webp"
        "projects/sram/sram-3d-phone.webp"
        "projects/sram/sram-3d-final-1x.webp"
        "projects/sram/sram-3d-final-2x.webp"
        "projects/sram/sram-3d-final-phone.webp"
        "js/stack3d.js"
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

      # The cells and wires of the CNN accelerator's layouts, from the files that Innovus wrote
      layoutsFor =
        pkgs:
        pkgs.runCommand "wculhane-cnn-layouts" { nativeBuildInputs = [ pkgs.python3 ]; } ''
          cd ${
            pkgs.lib.fileset.toSource {
              root = ./src/projects/cnn-accelerator/_simulation;
              fileset = pkgs.lib.fileset.unions [
                ./src/projects/cnn-accelerator/_simulation/extract_adders.py
                ./src/projects/cnn-accelerator/_simulation/extract_cell_lib.py
                ./src/projects/cnn-accelerator/_simulation/extract_gates.py
                ./src/projects/cnn-accelerator/_simulation/extract_layout.py
                ./src/projects/cnn-accelerator/_simulation/extract_states.py
                ./src/projects/cnn-accelerator/_simulation/match_sums.py
              ];
            }
          }
          export LAYOUTS="$out"
          mkdir "$out"
          source=${coursework}/asic_fpga/project/layout
          python3 extract_layout.py "$source" &
          python3 extract_gates.py "$source"
          wait $!
          # These need what extract_gates.py makes.
          python3 extract_states.py "$source" &
          python3 extract_adders.py "$source"
          wait $!
        '';

      # Only the data that the figures of the HLS version use
      hlsFor =
        pkgs:
        pkgs.runCommand "wculhane-cnn-hls" { } ''
          install -Dm644 ${hls-coursework}/physical_sys/proj2/report/data/timing-ff6c05f/trace/vsim_n11.csv \
            "$out/transfers.csv"
        '';

      # The layouts of the original and redesigned SRAMs, and their simulated waveforms
      sramFor =
        pkgs:
        pkgs.runCommand "wculhane-sram"
          {
            nativeBuildInputs = [ (pkgs.python3.withPackages (ps: [ ps.gdstk ])) ];
          }
          ''
            cd ${
              pkgs.lib.fileset.toSource {
                root = ./src/projects/sram/_simulation;
                fileset = pkgs.lib.fileset.unions [
                  ./src/projects/sram/_simulation/designs.py
                  ./src/projects/sram/_simulation/gds.py
                  ./src/projects/sram/_simulation/waveforms.py
                ];
              }
            }
            mkdir "$out"
            results=${vlsi-project}/results
            python3 gds.py original "$results"/submitted/sram_vanilla.{gds,cdl} "$out/layout.json"
            python3 gds.py final "$results"/final/sram_vanilla.{gds,cdl} "$out/layout-final.json"
            python3 waveforms.py "$results"/{submitted,final}/timing.tr0.gz "$out/waveforms.json"
          '';

      # The 3D viewer, as a script and the WebAssembly that it loads
      stack3dFor =
        pkgs:
        pkgs.rustPlatform.buildRustPackage {
          pname = "stack3d";
          version = "0.1.0";
          src = nixpkgs.lib.fileset.toSource {
            root = ./stack3d;
            fileset = nixpkgs.lib.fileset.unions [
              ./stack3d/Cargo.toml
              ./stack3d/Cargo.lock
              ./stack3d/src
            ];
          };
          cargoLock.lockFile = ./stack3d/Cargo.lock;
          nativeBuildInputs = [
            pkgs.binaryen
            pkgs.lld
            pkgs.wasm-bindgen-cli_0_2_130 # the version in Cargo.toml
          ];
          buildPhase = ''
            runHook preBuild
            cargo build --offline --release --target wasm32-unknown-unknown
            wasm-bindgen --target web --no-typescript --out-dir pkg \
              target/wasm32-unknown-unknown/release/stack3d.wasm
            wasm-opt -Os pkg/stack3d_bg.wasm -o pkg/stack3d_bg.wasm
            runHook postBuild
          '';
          doCheck = false; # it has its own check
          installPhase = ''
            runHook preInstall
            install -Dm644 -t "$out" pkg/stack3d.js pkg/stack3d_bg.wasm
            runHook postInstall
          '';
        };

      # The pictures that the pages show before their 3D views load. These run the viewer in a browser, so
      # they only have the files that the viewer needs.
      capture =
        pkgs: name: files: arguments:
        pkgs.runCommand "wculhane-${name}-3d"
          {
            nativeBuildInputs = [
              (pkgs.python3.withPackages (ps: [
                ps.brotli
                ps.fonttools
                ps.numpy
                ps.pillow
                ps.playwright
              ]))
            ];
            env.PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.selectBrowsers {
              withChromium = false;
              withFfmpeg = false;
              withFirefox = false;
              withWebkit = false;
            };
          }
          ''
            mkdir "$out"
            HOME="$TMPDIR" python3 ${
              nixpkgs.lib.fileset.toSource {
                root = ./src;
                fileset = nixpkgs.lib.fileset.unions (
                  [
                    ./src/js/_figures/assets.py
                    ./src/js/_figures/capture.py
                    ./src/js/_figures/controls-3d.py
                    ./src/js/compass.js
                    ./src/js/dom.js
                    ./src/js/looks.js
                    ./src/js/rulers.js
                    ./src/js/stack-view.js
                    ./src/js/viewer.js
                  ]
                  ++ files
                );
              }
            }/projects/${name}/_figures/capture.py ${stack3dFor pkgs} ${arguments} "$out"
          '';

      chip3dFor =
        pkgs:
        capture pkgs "cnn-accelerator" [
          ./src/projects/cnn-accelerator/_figures/assets.py
          ./src/projects/cnn-accelerator/_figures/capture.py
          ./src/projects/cnn-accelerator/_figures/chip-3d.py
          ./src/projects/cnn-accelerator/_figures/meta.json
          ./src/projects/cnn-accelerator/cnn-chip-3d.js
          ./src/projects/cnn-accelerator/cnn-chip-scene.js
          ./src/projects/cnn-accelerator/cnn-chip-worker.js
          ./src/projects/cnn-accelerator/cnn-gates.js
          ./src/projects/cnn-accelerator/cnn-gates-gl.js
          ./src/projects/cnn-accelerator/cnn-gates-worker.js
          ./src/projects/cnn-accelerator/cnn-shades.js
        ] "${layoutsFor pkgs}";

      sram3dFor =
        pkgs:
        capture pkgs "sram" [
          ./src/projects/sram/_figures/assets.py
          ./src/projects/sram/_figures/capture.py
          ./src/projects/sram/_figures/chip-3d.py
          ./src/projects/sram/_figures/circuit.py
          ./src/projects/sram/_figures/meta.json
          ./src/projects/sram/sram-chip-3d.js
          ./src/projects/sram/sram-layout.js
        ] "${sramFor pkgs}";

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
          ./src/projects/sram/_figures
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "py") ./src/projects/sram/_simulation)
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
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "js") ./src/js)
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "js") ./src/projects/cnn-accelerator)
          (nixpkgs.lib.fileset.fileFilter (f: f.hasExt "js") ./src/projects/sram)
          ./src/projects/sram/_figures/meta.json
          ./src/projects/cnn-accelerator/_figures/meta.json
          ./src/projects/cnn-accelerator/_figures/rtl/convolver-stages.svg
          ./src/projects/cnn-accelerator/_figures/rtl/state-machines.html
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
          layouts = layoutsFor pkgs;
          stack3d = stack3dFor pkgs;
          chip3d = chip3dFor pkgs;
          sram3d = sram3dFor pkgs;
          hls = hlsFor pkgs;
          sram = sramFor pkgs;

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
                  --input layouts=${layouts} \
                  --input stack3d=${stack3d} \
                  --input chip3d=${chip3d} \
                  --input sram3d=${sram3d} \
                  --input hls=${hls} \
                  --input sram=${sram} \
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
            layouts
            stack3d
            chip3d
            sram3d
            hls
            sram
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

          # Apart from each other and the build, so that they can all run at the same time
          stack3dCheck =
            name: tools: script:
            (stack3dFor pkgs).overrideAttrs (old: {
              pname = "stack3d-${name}";
              nativeBuildInputs = old.nativeBuildInputs ++ tools;
              buildPhase = script;
              installPhase = ''touch "$out"'';
            });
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
                nativeBuildInputs = [
                  (pkgs.python3.withPackages (ps: [
                    ps.brotli
                    ps.fonttools
                    ps.gdstk
                    ps.jinja2
                    ps.markdown-it-py
                    ps.mdit-py-plugins
                    ps.numpy
                    ps.pillow
                  ]))
                ];
              }
              ''
                LAYOUTS=${layoutsFor pkgs} PYTHONPATH=${generator} python3 -m unittest discover -s ${tests}/tests -v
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
                LAYOUTS=${layoutsFor pkgs} SRAM=${sramFor pkgs} node --import ./tests/js_loader.mjs --test tests/test_*.mjs
                touch "$out"
              '';

          stack3d-unit = stack3dCheck "unit" [ ] "cargo test --offline";

          stack3d-lint = stack3dCheck "lint" [ pkgs.clippy pkgs.rustfmt ] ''
            cargo fmt --check
            cargo clippy --offline --target wasm32-unknown-unknown -- -D warnings
            cargo clippy --offline --tests -- -D warnings
          '';

          nix =
            pkgs.runCommand "wculhane-nix-fmt"
              {
                nativeBuildInputs = [ pkgs.nixfmt ];
              }
              ''
                nixfmt --check ${./flake.nix}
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
          layouts = layoutsFor pkgs;
          stack3d = stack3dFor pkgs;
          chip3d = chip3dFor pkgs;
          sram3d = sram3dFor pkgs;
          hls = hlsFor pkgs;
          sram = sramFor pkgs;

          serve = pkgs.writeShellApplication {
            name = "serve-site";
            runtimeInputs = [ pythonEnv ];
            text = ''
              exec python3 -m sitegen serve \
                --doc-dir ${docs} \
                --font-dir ${fonts} \
                --input sim=${simulation} \
                --input layouts=${layouts} \
                --input stack3d=${stack3d} \
                --input chip3d=${chip3d} \
                --input sram3d=${sram3d} \
                --input hls=${hls} \
                --input sram=${sram} \
                --package stack3d=stack3d \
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
              pkgs.cargo
              pkgs.clippy
              pkgs.lld
              pkgs.nixfmt
              pkgs.nodejs
              pkgs.ruff
              pkgs.rustc
              pkgs.rustfmt
            ];
          };
        }
      );

      formatter = forAllSystems (pkgs: pkgs.nixfmt);
    };
}
