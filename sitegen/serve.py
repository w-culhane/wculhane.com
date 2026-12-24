"""Preview the site, rebuilding and reloading it on changes."""

from __future__ import annotations

import http.server
import importlib
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Any

CODE_DIR = Path(__file__).parent
NIX_STORE = Path("/nix/store")


def _is_nix_store_path(path: Path) -> bool:
    try:
        return path.resolve().is_relative_to(NIX_STORE)
    except OSError:
        return False


def _rotate_build_root(state: dict[str, Any], next_gen: int, next_root: Path) -> Path | None:
    """Swap in next_root while retaining the previous generation for one extra cycle."""
    retire: Path | None = state["prev"]
    state["prev"] = state["root"] if state["gen"] > 0 else None
    state["gen"] = next_gen
    state["root"] = next_root
    return retire


def _load_build_site() -> Any:
    """Import the generator again so that edits to it apply without a restart."""
    for name in list(sys.modules):
        if name == __name__:
            continue
        if name == __package__ or name.startswith(f"{__package__}."):
            del sys.modules[name]
    return importlib.import_module(f"{__package__}.build").build_site


def _build_package(name: str) -> Path | None:
    """Build a package of the flake in the current directory, and return where it is."""
    print(f"[building {name}]", flush=True)
    command = ["nix", "build", "--no-link", "--print-out-paths", f".#{name}"]
    try:
        result = subprocess.run(command, stdout=subprocess.PIPE, text=True, check=False)
    except OSError as exc:
        print(f"[build error] ({name}): {exc}", file=sys.stderr, flush=True)
        return None
    if result.returncode != 0:
        print(f"[build error] ({name}): the last one that worked is still used", file=sys.stderr, flush=True)
        return None
    return Path(result.stdout.strip())


def _snapshot_inputs(
    src_dir: Path,
    template_dir: Path,
    doc_dir: Path | None = None,
    font_dir: Path | None = None,
    inputs: dict[str, Path] | None = None,
) -> dict[str, tuple[int, int]]:
    snap: dict[str, tuple[int, int]] = {}
    if not _is_nix_store_path(CODE_DIR):
        for path in CODE_DIR.glob("*.py"):
            if path.is_file():
                st = path.stat()
                snap[str(path)] = (st.st_mtime_ns, st.st_size)
    roots: list[Path | None] = [src_dir, template_dir, doc_dir, font_dir, *(inputs or {}).values()]
    for root_dir in roots:
        if root_dir is None or not root_dir.is_dir() or _is_nix_store_path(root_dir):
            continue
        for p in sorted(root_dir.rglob("*")):
            if p.is_file():
                rel = p.relative_to(root_dir)
                if any(part.startswith(".") or part == "__pycache__" for part in rel.parts):
                    continue
                try:
                    st = p.stat()
                except FileNotFoundError:
                    continue
                snap[str(p)] = (st.st_mtime_ns, st.st_size)
    return snap


def _snapshot_package(folder: Path) -> dict[str, tuple[int, int]]:
    """The same for the source of a package, without what Cargo builds in it"""
    snap = {}
    for root, folders, files in folder.walk():
        folders[:] = [name for name in folders if name != "target" and not name.startswith(".")]
        for name in files:
            try:
                st = (root / name).stat()
            except FileNotFoundError:
                continue
            snap[str(root / name)] = (st.st_mtime_ns, st.st_size)
    return snap


def serve_site(
    src_dir: Path,
    template_dir: Path,
    host: str,
    port: int,
    base_url: str,
    site_title: str,
    doc_dir: Path | None = None,
    font_dir: Path | None = None,
    inputs: dict[str, Path] | None = None,
    packages: dict[str, Path] | None = None,
) -> int:
    """Serve the site. `packages` has the folders of inputs that are built again when those change."""
    figure_inputs: dict[str, Path] = dict(inputs or {})

    with tempfile.TemporaryDirectory(prefix="wculhane-site-") as tmp_root_str:
        tmp_root = Path(tmp_root_str)
        lock = threading.Lock()
        session = uuid.uuid4().hex
        state: dict[str, Any] = {"gen": 0, "root": tmp_root / "build-0", "prev": None}
        asset_cache: dict[Path, Any] = {}

        def rebuild(reason: str, clear_cache: bool = False) -> None:
            if clear_cache:
                asset_cache.clear()
            next_gen = state["gen"] + 1
            next_root = tmp_root / f"build-{next_gen}"
            try:
                pages = _load_build_site()(
                    src_dir=src_dir,
                    template_dir=template_dir,
                    dst_dir=next_root,
                    doc_dir=doc_dir,
                    font_dir=font_dir,
                    inputs=figure_inputs,
                    base_url=base_url,
                    site_title=site_title,
                    live_reload=f"{session}-{next_gen}",
                    asset_cache=asset_cache,
                )
            except Exception as exc:
                print(f"[build error] ({reason}): {exc}", file=sys.stderr, flush=True)
                shutil.rmtree(next_root, ignore_errors=True)
                return

            with lock:
                retire = _rotate_build_root(state, next_gen, next_root)

            if retire is not None and retire.exists():
                shutil.rmtree(retire, ignore_errors=True)
            print(
                f"[built #{next_gen}] {len(pages)} page(s) ({reason})",
                flush=True,
            )

        rebuild("initial")

        stop_event = threading.Event()

        def watch_loop() -> None:
            last_snap = _snapshot_inputs(src_dir, template_dir, doc_dir, font_dir, figure_inputs)
            sources = {name: _snapshot_package(folder) for name, folder in (packages or {}).items()}
            while not stop_event.wait(0.3):
                for name, folder in (packages or {}).items():
                    now = _snapshot_package(folder)
                    if now != sources[name]:
                        sources[name] = now
                        built = _build_package(name)
                        if built is not None and built != figure_inputs.get(name):
                            figure_inputs[name] = built
                            rebuild(f"built {name}", clear_cache=True)
                current_snap = _snapshot_inputs(src_dir, template_dir, doc_dir, font_dir, figure_inputs)
                if current_snap != last_snap:
                    changed = sorted(
                        (set(current_snap) ^ set(last_snap))
                        | {
                            k
                            for k in set(current_snap) & set(last_snap)
                            if current_snap[k] != last_snap[k]
                        }
                    )
                    last_snap = current_snap
                    code_changed = any(Path(c).parent == CODE_DIR for c in changed)
                    summary = ", ".join(Path(c).name for c in changed[:3])
                    if len(changed) > 3:
                        summary += f" (+{len(changed) - 3} more)"
                    rebuild(f"changed: {summary}", clear_cache=code_changed)

        watcher = threading.Thread(target=watch_loop, daemon=True)
        watcher.start()

        class DevHandler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args: Any, **kwargs: Any) -> None:
                with lock:
                    current_root = str(state["root"])
                super().__init__(*args, directory=current_root, **kwargs)

            def end_headers(self) -> None:
                self.send_header("Cache-Control", "no-store")
                super().end_headers()

            def send_error(
                self, code: int, message: str | None = None, explain: str | None = None
            ) -> None:
                if code == 404:
                    not_found = Path(self.directory) / "404.html"
                    if not_found.is_file():
                        body = not_found.read_bytes()
                        self.send_response(404)
                        self.send_header("Content-Type", "text/html; charset=utf-8")
                        self.send_header("Content-Length", str(len(body)))
                        self.end_headers()
                        if self.command != "HEAD":
                            self.wfile.write(body)
                        return
                super().send_error(code, message, explain)

            def do_GET(self) -> None:
                if self.path == "/__reload":
                    with lock:
                        payload = f"{session}-{state['gen']}".encode("ascii")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/plain; charset=utf-8")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return
                super().do_GET()

            def log_message(self, format: str, *args: Any) -> None:
                if args and isinstance(args[0], str) and "/__reload" in args[0]:
                    return
                super().log_message(format, *args)

        class ReusableThreadingHTTPServer(http.server.ThreadingHTTPServer):
            allow_reuse_address = True
            request_queue_size = 128  # pages load dozens of files at once, and 5 made some take seconds

        server = ReusableThreadingHTTPServer((host, port), DevHandler)
        print(
            f"Serving http://{host}:{port} (watching {src_dir} and {template_dir}, Ctrl-C to stop)",
            flush=True,
        )
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nStopping dev server.", flush=True)
        finally:
            stop_event.set()
            server.server_close()
    return 0
