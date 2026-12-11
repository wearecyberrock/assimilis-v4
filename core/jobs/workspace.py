"""Job workspaces. A job starts as a copy of its role folder (ICM: instantiate by copying), plus goal.md and
status.md. Each stage writes into its own output/ and gets a check.md whose first line is `pass` or `fail: <why>`."""
from __future__ import annotations

import json
import re
import shutil
import time
import uuid
from pathlib import Path

from core import paths
from core.roles import role_dir


def jobs_dir() -> Path:
    return paths.sub("jobs")


def create(role: str, goal: str, job_id: str | None = None, meta: dict | None = None) -> Path:
    jid = job_id or f"job-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}"
    ws = jobs_dir() / jid
    shutil.copytree(role_dir(role), ws, ignore=shutil.ignore_patterns("__pycache__"))
    (ws / "goal.md").write_text(f"# Goal\n\n{goal.strip()}\n", "utf-8")
    (ws / "job.json").write_text(json.dumps({"id": jid, "role": role, "created": time.time(), **(meta or {})}, indent=1), "utf-8")
    for st in (ws / "stages").glob("[0-9][0-9]_*"):
        (st / "output").mkdir(exist_ok=True)
    set_status(ws, "not started")
    return ws


def set_status(ws: Path, line: str, detail: str = "") -> None:
    (ws / "status.md").write_text(line.strip() + "\n" + (f"\n{detail.strip()}\n" if detail else ""), "utf-8")


def status(ws: Path) -> str:
    try:
        return (ws / "status.md").read_text("utf-8").splitlines()[0].strip()
    except (OSError, IndexError):
        return "unknown"


def output_path(stage_dir: Path, contract: dict) -> Path:
    """The first backticked path under ## Output, relative to the stage folder (default output/result.md)."""
    m = re.search(r"`([^`]+)`", contract.get("output", ""))
    rel = m.group(1) if m else "output/result.md"
    p = (stage_dir / rel).resolve()
    return p if str(p).startswith(str(stage_dir.resolve())) else stage_dir / "output" / "result.md"


def write_check(stage_dir: Path, passed: bool, why: str, by: str) -> Path:
    p = stage_dir / "output" / "check.md"
    p.parent.mkdir(exist_ok=True)
    p.write_text(("pass" if passed else f"fail: {why.strip() or 'no reason given'}") + f"\n\nChecked by: {by}\n"
                 + (f"\n{why.strip()}\n" if passed and why.strip() else ""), "utf-8")
    return p


def read_check(stage_dir: Path) -> tuple[bool | None, str]:
    try:
        first = (stage_dir / "output" / "check.md").read_text("utf-8").splitlines()[0].strip()
    except (OSError, IndexError):
        return None, ""
    return (True, "") if first.lower() == "pass" else (False, first.partition(":")[2].strip())


def meta(ws: Path) -> dict:
    try:
        return json.loads((ws / "job.json").read_text("utf-8"))
    except (OSError, ValueError):
        return {}


def list_jobs() -> list[dict]:
    out = []
    for ws in sorted(jobs_dir().iterdir(), reverse=True):
        if (ws / "goal.md").exists():
            goal = (ws / "goal.md").read_text("utf-8").replace("# Goal", "").strip()
            out.append({"id": ws.name, "status": status(ws), "goal": goal[:200], "role": meta(ws).get("role")})
    return out
