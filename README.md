# wculhane.com

    nix run            # preview with live reload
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
    - `_simulation/`: scripts that make the data for the CNN accelerator. The build only runs
      `simulate.py`. The ones for the layouts need files that came from the chip design tools.
  - `css/style.css` is on every page. `styles = ["viewer", "figures"]` in a page's frontmatter
    adds `css/viewer.css` and then `css/figures.css`, which has what the projects' figures share.
    A project's own stylesheet goes after them by its path, as in `"/projects/sram/sram.css"`.
    `scripts = [...]` in frontmatter adds ES module scripts the same way.
    The build adds the styles and scripts for tables of contents and course flowcharts.
  - `js/` has the scripts that aren't for one project. The projects' scripts share `dom.js` and
    `viewer.js`, the pan and zoom viewer for the layouts.
  - `media/` has the videos for `video:` placeholders, with an image to show before each plays.
  - A heading can end with a date in braces, as in `### Title {Spring 2026}`. The date isn't part
    of its anchor.
- `sitegen/`: the code that builds the site. It also fills in the other placeholders: `courses:`
  (with settings in the page's frontmatter), `resume:`, `player:`, and `video:`.
- `templates/`: Jinja templates for the HTML around each page (`base.html`), the course flowcharts
  and tables (`courses.html`), redirects from old paths (`redirect.html`), and the script that
  reloads the preview (`live-reload.html`)
- `tests/`: unit tests for `sitegen/`, run by `nix flake check` along with JS (`biome.json`) and
  Python (`ruff.toml`) lint checks.

The resume, the course flowcharts, and the RTL of the CNN accelerator come from other repositories,
through `flake.nix`. The build simulates the RTL with `simulate.py` to get the data
behind some of the figures. `nix build .#simulation` runs only that.
