# wculhane.com

    nix run            # preview with live reload, which also builds stack3d/ again when it changes
    nix build          # build the site into result/
    nix flake check    # build it, run tests and linters, and check links and required files

Pushing to `tonic` deploys the site to GitHub Pages.

## Layout

- `src/`: pages in Markdown, and files that go on the site exactly as they are. Folders that start
  with `_` are left out, and have what the build uses to make the rest.
  - `projects/` has a folder for each project, with its page, scripts, stylesheet, and images, and:
    - `_figures/`: what the build makes figures from. `<!-- figure:_figures/rtl/timing -->` in a
      page is replaced with the `.svg` or `.html` at that path from the page, or the output of
      `render()` in the `.py`. Values after the path, as in `lit="cell"`, are passed to `render()`,
      along with `inputs` (named input directories such as `sim`, and `fonts`) and `load_plugin`
      (to share per-build plugin imports) when declared as parameters.
      `files()` in `assets.py` makes image, palette, metadata, and data files that pages load,
      which go in the project's folder on the site. The names of the CNN accelerator's data files
      have a hash of what is in them, so browsers don't mix old and new ones.
      `capture.py` runs the 3D view in a headless browser to take the pictures that the page shows
      before it loads. `nix build .#chip3d` and `nix build .#sram3d` make only the pictures.
    - `_simulation/`: scripts that make the data for the figures, which the build runs. For the CNN
      accelerator, `simulate.py` is for the RTL. The others are for the layouts, and write to
      `$LAYOUTS`. For the SRAMs, `gds.py` reads the layouts, with the names and circuits of each
      from `designs.py`, and `waveforms.py` reads the waveforms from HSPICE.
      `sram/_figures/timing.py` can also print the delays in them.
  - `css/style.css` is on every page. `styles = ["viewer", "figures"]` in a page's frontmatter
    adds `css/viewer.css` and then `css/figures.css`, which has what the projects' figures share.
    A project's own stylesheet goes after them by its path, as in `"/projects/sram/sram.css"`.
    `scripts = [...]` in frontmatter adds ES module scripts the same way.
    The build adds the styles and scripts for tables of contents and course flowcharts.
  - `js/` has the scripts that aren't for one project. The projects' scripts share `dom.js` and
    `viewer.js`, the pan and zoom viewer for the layouts, and `stack-view.js`, the one for 3D.
  - `media/` has the videos for `video:` placeholders, with an image to show before each plays.
  - A heading can end with a date in braces, as in `### Title {Spring 2026}`. The date isn't part
    of its anchor.
- `stack3d/`: a Rust crate that draws layouts in 3D with WebGL2, which the build turns into
  `/js/stack3d.js` and the WebAssembly that it loads (`src/js/_figures/assets.py`). It takes layers
  with heights, boxes on them, and shapes that repeat, and doesn't know what they are from. Layers
  with thousands of long boxes are drawn as flat pictures from far away, to be fast enough on
  laptops. A project's own script gives it those, as `cnn-chip-3d.js` and `sram-chip-3d.js` do, and
  `src/js/stack-view.js` handles the controls. Shift+D, or `?debug` in a page's address, shows how
  fast its 3D views are (`stack-debug.js`).
  `wasm-bindgen` has to be the same version in `Cargo.toml` and `flake.nix`.
- `sitegen/`: the code that builds the site. It also fills in the other placeholders: `courses:`
  (with settings in the page's frontmatter), `resume:`, `player:`, and `video:`.
- `templates/`: Jinja templates for the HTML around each page (`base.html`), the course flowcharts
  and tables (`courses.html`), redirects from old paths (`redirect.html`), and the script that
  reloads the preview (`live-reload.html`)
- `tests/`: unit tests for `sitegen/`, run by `nix flake check` along with JS (`biome.json`) and
  Python (`ruff.toml`) lint checks. The tests for `stack3d/` are in its own files.

The resume, the course flowcharts, and the original files behind the projects' figures come from
other repositories, through `flake.nix`: the CNN accelerator's RTL and layouts, the DMA transfers of
its HLS version, and the SRAMs' layouts and waveforms. If a file here can be made from another, the
build should make it. Deploying needs a token that can read the private repositories, which
`.github/workflows/deploy-pages.yml` lists.

The build simulates the RTL with `simulate.py` to get the data behind some of the figures, and reads
its layouts, which are in the same repository. `nix build .#simulation`, `.#layouts`, and `.#sram`
run only those. The layouts take a few minutes, but only when they or the scripts change.
