#!/usr/bin/env python3
"""Zero-rebuild portable zip exporter for Assimilis V4.

Packages the clean source tree (launchers, core, server, mcp, ui, roles, harnesses, scripts, docs)
into a portable zip archive excluding `./data/`, `.venv/`, secrets, `.git/`, caches, and build artifacts.
Unzip on any machine and run `start.bat` / `start.ps1` / `./start.sh` to cold-boot cleanly.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import os
import stat
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

EXCLUDED_DIRS = {
    "data", ".venv", "venv", "env", ".git", "__pycache__", ".pytest_cache",
    ".mypy_cache", ".ruff_cache", "node_modules", "dist", "build", ".idea", ".vscode",
}

EXCLUDED_FILE_GLOBS = (
    ".env", ".env.*", "*.pyc", "*.pyo", "*.pyd", "*.token", "*.key", "*.pem",
    "*.p12", "*.pfx", "secrets.*", "auth.json", "credentials*.json", ".DS_Store", "Thumbs.db",
)

HERMES_SKIP_DIRS = {".git", "tests", "apps", "docs", "node_modules", "__pycache__", ".venv"}


def _is_excluded_file(name: str) -> bool:
    low = name.lower()
    return any(fnmatch.fnmatch(low, pat) for pat in EXCLUDED_FILE_GLOBS)


def export_portable(root: Path = ROOT, output: Path | None = None, *,
                    include_hermes: bool = False) -> dict:
    root = Path(root).resolve()
    out_path = Path(output).resolve() if output else (root / "dist" / "assimilis-v4-portable.zip")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    archive_prefix = "assimilis-v4"
    count = 0

    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for dirpath, dirnames, filenames in os.walk(root):
            cur = Path(dirpath)
            rel_dir = cur.relative_to(root)
            parts = rel_dir.parts

            # Prune excluded directories in-place
            kept: list[str] = []
            for d in sorted(dirnames):
                if d in EXCLUDED_DIRS or d.endswith(".egg-info"):
                    continue
                if parts == ("vendor",) and d == "hermes-agent" and not include_hermes:
                    continue
                if len(parts) >= 2 and parts[:2] == ("vendor", "hermes-agent") and d in HERMES_SKIP_DIRS:
                    continue
                kept.append(d)
            dirnames[:] = kept

            for fname in sorted(filenames):
                if _is_excluded_file(fname):
                    continue
                fpath = cur / fname
                if fpath == out_path or not fpath.is_file():
                    continue
                arcname = str(Path(archive_prefix) / rel_dir / fname).replace("\\", "/")
                st = fpath.stat()
                zi = zipfile.ZipInfo(arcname)
                zi.compress_type = zipfile.ZIP_DEFLATED
                mode = stat.S_IMODE(st.st_mode)
                if fname.endswith(".sh"):
                    mode |= 0o755
                zi.external_attr = (stat.S_IFREG | mode) << 16
                zf.writestr(zi, fpath.read_bytes())
                count += 1

    return {"ok": True, "output": str(out_path), "files": count, "bytes": out_path.stat().st_size}


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Export a clean zero-rebuild portable Assimilis V4 zip")
    p.add_argument("--out", default="", help="Output zip path (default: dist/assimilis-v4-portable.zip)")
    p.add_argument("--root", default=str(ROOT), help="Source root directory")
    p.add_argument("--include-hermes", action="store_true", help="Bundle vendor/hermes-agent runtime files inside the zip")
    args = p.parse_args(argv)
    res = export_portable(Path(args.root), Path(args.out) if args.out else None, include_hermes=args.include_hermes)
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
