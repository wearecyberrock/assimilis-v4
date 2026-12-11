"""Role folders in the ICM layout (Van Clief's five pieces; sources in docs/ICM-NOTES.md):

    roles/<role>/AGENTS.md            the map: identity + route by what just happened (CLAUDE.md = "@AGENTS.md")
    roles/<role>/_system/voice.md     the system folder: judgment that never changes between runs
    roles/<role>/_system/rules.md     hand-written rules; corrections taught twice are appended here
    roles/<role>/_system/tools.json   {"toolsets": [...], "tier": "..."}
    roles/<role>/stages/NN_name/CONTEXT.md   one folder per stage: ## Input, ## Do, ## Output, ## Check
    roles/<role>/_scripts/            small scripts for checks with one right answer
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from core.paths import ROOT

ROLES_DIR = ROOT / "roles"
HEADINGS = ("input", "do", "output", "check")


def list_roles(directory: Path | None = None) -> list[str]:
    d = directory or ROLES_DIR
    return sorted(p.name for p in d.iterdir() if (p / "AGENTS.md").exists()) if d.exists() else []


def parse_contract(text: str) -> dict:
    """Split a stage CONTEXT.md into its four headings. Missing headings come back empty."""
    out = {h: "" for h in HEADINGS}
    title = next((ln[2:].strip() for ln in text.splitlines() if ln.startswith("# ")), "")
    for m in re.finditer(r"^##\s+(\w+)\s*\n(.*?)(?=^##\s|\Z)", text, re.M | re.S):
        key = m.group(1).lower()
        if key in out:
            out[key] = m.group(2).strip()
    out["title"] = title
    return out


def stages(role_dir: Path) -> list[dict]:
    sd = role_dir / "stages"
    if not sd.is_dir():
        return []
    found = []
    for d in sorted(p for p in sd.iterdir() if p.is_dir() and re.match(r"^\d{2}_", p.name)):
        ctx = d / "CONTEXT.md"
        if ctx.is_file():
            found.append({"name": d.name, **parse_contract(ctx.read_text("utf-8"))})
    return found


def role_dir(name: str, directory: Path | None = None) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", name or ""):
        raise FileNotFoundError(f"bad role name {name!r}")
    d = (directory or ROLES_DIR) / name
    if not (d / "AGENTS.md").exists():
        raise FileNotFoundError(f"role '{name}' not found in {d.parent}")
    return d


def load_role(name: str = "default", directory: Path | None = None) -> dict:
    d = role_dir(name, directory)
    read = lambda f: (d / f).read_text("utf-8").strip() if (d / f).exists() else ""  # noqa: E731
    try:
        tools = json.loads(read("_system/tools.json") or "{}")
    except ValueError:
        tools = {}
    # "role"/"opinion"/"rules" keep the names the seam and the UI already use.
    return {"name": name, "role": read("AGENTS.md"), "opinion": read("_system/voice.md"), "rules": read("_system/rules.md"),
            "tools": tools, "toolsets": tools.get("toolsets"), "tier": tools.get("tier"), "stages": stages(d), "path": str(d)}


def append_rule(name: str, rule: str, source: str, owner: str, directory: Path | None = None) -> None:
    """'Fix it twice, change the file': a repeated correction becomes a line in the role's own rules.md."""
    p = role_dir(name, directory) / "_system" / "rules.md"
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("a", encoding="utf-8") as f:
        f.write(f"- {' '.join(rule.split())}  _(from {source}, by {owner})_\n")
