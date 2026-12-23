#!/usr/bin/env python3
"""Build, check, or serve wculhane.com. The code is in sitegen/."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from sitegen.build import DEFAULT_BASE_URL, DEFAULT_SITE_TITLE, build_site
from sitegen.check import check_site
from sitegen.serve import serve_site


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build, check, or serve wculhane.com")
    sub = parser.add_subparsers(dest="command", required=True)

    p_build = sub.add_parser("build", help="Build the static site")
    p_build.add_argument("--src", type=Path, default=Path("src"))
    p_build.add_argument("--figures", type=Path, default=Path("figures"))
    p_build.add_argument("--doc-dir", type=Path, default=None)
    p_build.add_argument("--font-dir", type=Path, default=None)
    p_build.add_argument("--sim-dir", type=Path, required=True)
    p_build.add_argument("--template", type=Path, default=Path("templates/base.html"))
    p_build.add_argument("--dst", type=Path, required=True)
    p_build.add_argument("--base-url", default=DEFAULT_BASE_URL)
    p_build.add_argument("--site-title", default=DEFAULT_SITE_TITLE)

    p_check = sub.add_parser("check", help="Validate a built static site")
    p_check.add_argument("--dst", type=Path, required=True)
    p_check.add_argument("--base-url", default=DEFAULT_BASE_URL)
    p_check.add_argument(
        "--require-file",
        action="append",
        default=[],
        help="Additional file (relative to --dst) that must exist and be non-empty",
    )

    p_serve = sub.add_parser("serve", help="Run local live-reload preview server")
    p_serve.add_argument("--src", type=Path, default=Path("src"))
    p_serve.add_argument("--figures", type=Path, default=Path("figures"))
    p_serve.add_argument("--doc-dir", type=Path, default=None)
    p_serve.add_argument("--font-dir", type=Path, default=None)
    p_serve.add_argument("--sim-dir", type=Path, required=True)
    p_serve.add_argument("--template", type=Path, default=Path("templates/base.html"))
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8000)
    p_serve.add_argument("--base-url", default=DEFAULT_BASE_URL)
    p_serve.add_argument("--site-title", default=DEFAULT_SITE_TITLE)

    args = parser.parse_args(argv)

    if args.command == "build":
        pages = build_site(
            src_dir=args.src,
            figure_dir=args.figures,
            template_path=args.template,
            dst_dir=args.dst,
            doc_dir=args.doc_dir,
            font_dir=args.font_dir,
            sim_dir=args.sim_dir,
            base_url=args.base_url,
            site_title=args.site_title,
        )
        print(f"Built {len(pages)} page(s) into {args.dst}")
        return 0

    if args.command == "check":
        errors = check_site(
            dst_dir=args.dst,
            base_url=args.base_url,
            required_files=args.require_file,
        )
        if errors:
            for err in errors:
                print(f"ERROR: {err}", file=sys.stderr)
            return 1
        print(f"All checks passed for {args.dst}")
        return 0

    if args.command == "serve":
        return serve_site(
            src_dir=args.src,
            figure_dir=args.figures,
            template_path=args.template,
            host=args.host,
            port=args.port,
            base_url=args.base_url,
            site_title=args.site_title,
            doc_dir=args.doc_dir,
            font_dir=args.font_dir,
            sim_dir=args.sim_dir,
        )

    return 2


if __name__ == "__main__":
    raise SystemExit(main())
