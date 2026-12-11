"""ICM role folders: roles/<role>/{ROLE.md, OPINION.md, RULES.md, tools.json}. Folders beat agents."""
from __future__ import annotations

import json
from pathlib import Path

from core.paths import ROOT

ROLES_DIR = ROOT / "roles"


def list_roles(directory: Path | None = None) -> list[str]:
    d = directory or ROLES_DIR
    return sorted(p.name for p in d.iterdir() if (p / "ROLE.md").exists()) if d.exists() else []


def load_role(name: str = "default", directory: Path | None = None) -> dict:
    d = (directory or ROLES_DIR) / name
    if not (d / "ROLE.md").exists():
        raise FileNotFoundError(f"role '{name}' not found in {d.parent}")
    read = lambda f: (d / f).read_text("utf-8").strip() if (d / f).exists() else ""  # noqa: E731
    try:
        tools = json.loads(read("tools.json") or "{}")
    except ValueError:
        tools = {}
    return {"name": name, "role": read("ROLE.md"), "opinion": read("OPINION.md"), "rules": read("RULES.md"),
            "tools": tools, "toolsets": tools.get("toolsets"), "tier": tools.get("tier")}
