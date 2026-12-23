# wculhane.com

    nix run            # preview with live reload
    nix build          # build the site into result/
    nix flake check    # build it and check links and required files

Pushing to `tonic` deploys the site to GitHub Pages.

## Layout

- `src/`: pages in Markdown, and files that go on the site exactly as they are
- `figures/`: what the build makes figures from. `<!-- figure:cnn/rtl/timing -->` in a page
  is replaced with the `.svg` or `.html` of that name, or the output of `render()` in the `.py`.
  `assets.py` makes image and data files that pages load.
- `scripts/`: `build.py` builds the site, and `cnn/` has scripts that make its data
- `templates/`: the HTML around each page

The resume, the course flowcharts, and the RTL of the CNN accelerator come from other repositories,
through `flake.nix`. The build simulates the RTL with `scripts/cnn/simulate.py` to get the data
behind some of the figures. `nix build .#simulation` runs only that.
