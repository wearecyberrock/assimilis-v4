"""Where Assimilis keeps its state. One gitignored ./data folder, portable by copy."""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def data_dir() -> Path:
    d = Path(os.environ.get("ASSIMILIS_DATA", ROOT / "data")).resolve()
    d.mkdir(parents=True, exist_ok=True)
    return d


def sub(*parts: str) -> Path:
    p = data_dir().joinpath(*parts)
    p.mkdir(parents=True, exist_ok=True)
    return p


def default_owner() -> str:
    return os.environ.get("ASSIMILIS_OWNER", "owner")
