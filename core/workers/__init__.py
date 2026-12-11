"""CLI workers: coding CLIs on this machine (the owner's own plans) that a job stage can hand its work to.

Each worker is its own module behind a feature flag (data/workers.json, {"claude_code": true, ...}; all on by
default). A disabled worker is never imported. A worker module exposes ID, LABEL, status(), start(task, workdir=,
model=, mcp_servers=) -> (Proc, ctx) and collect(proc, ctx, note, model) -> WorkerResult.
"""
from __future__ import annotations

import importlib
import json
import threading
from typing import Any

from core import paths
from core.workers.base import Note, WorkerResult, WorkerUnavailable

MODULES = {"claude_code": "core.workers.claude_code", "codex": "core.workers.codex", "antigravity": "core.workers.antigravity"}
_live: dict[str, Any] = {}  # run key -> Proc, so stop() can end a running CLI
_lock = threading.Lock()


def flags() -> dict[str, bool]:
    try:
        saved = json.loads((paths.data_dir() / "workers.json").read_text("utf-8"))
    except (OSError, ValueError):
        saved = {}
    return {k: bool(saved.get(k, True)) for k in MODULES}


def set_flag(worker: str, on: bool) -> dict[str, bool]:
    if worker not in MODULES:
        raise KeyError(worker)
    f = flags() | {worker: bool(on)}
    (paths.data_dir() / "workers.json").write_text(json.dumps(f, indent=1), "utf-8")
    return f


def module(worker: str):
    if worker not in MODULES:
        raise KeyError(f"unknown worker '{worker}' (one of {', '.join(MODULES)})")
    if not flags()[worker]:
        raise WorkerUnavailable(worker, "switched off", "turn it on in Settings > Workers")
    return importlib.import_module(MODULES[worker])


def status() -> list[dict]:
    out = []
    for wid, on in flags().items():
        row = {"id": wid, "enabled": on, "label": wid, "installed": False, "signed_in": False}
        if on:
            row |= importlib.import_module(MODULES[wid]).status()
        row["state"] = "off" if not on else "ready" if row["signed_in"] else "sign-in" if row["installed"] else "missing"
        out.append(row)
    return out


def run(worker: str, task: str, *, workdir: str, model: str = "", note: Note | None = None, key: str | None = None,
        mcp_servers: dict | None = None) -> WorkerResult:
    """Run one task to the end. `key` registers the process so stop(key) can kill it from another thread."""
    mod = module(worker)
    proc, ctx = mod.start(task, workdir=workdir, model=model, mcp_servers=mcp_servers)
    if key:
        with _lock:
            _live[key] = proc
    try:
        return mod.collect(proc, ctx, note or (lambda kind, data: None), model)
    finally:
        if key:
            with _lock:
                _live.pop(key, None)


def stop(key: str, reason: str = "stopped") -> bool:
    with _lock:
        proc = _live.get(key)
    if proc is None:
        return False
    proc.stop(reason)
    return True
