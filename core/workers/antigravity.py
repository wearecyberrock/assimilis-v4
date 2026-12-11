"""Google Antigravity (`agy`), headless, on the owner's Google account. Its tool steps stream to `note` as they happen,
so a job's run tree shows them live and its budget can stop a loop.

From the donor's server/api/agent_runtimes.py run_antigravity (the stream-json turn the chat also uses).
"""
from __future__ import annotations

import json
import os

from core.workers.base import Note, Proc, WorkerResult, WorkerUnavailable, antigravity_signed_in, fail, find_bin

ID, LABEL, BINS = "antigravity", "Antigravity", ["agy"]
DEFAULT_MODEL = os.environ.get("ASSIMILIS_ANTIGRAVITY_MODEL", "")
SIGNIN = "run `agy auth login` and sign in with Google"


def status() -> dict:
    b = find_bin(BINS)
    return {"id": ID, "label": LABEL, "installed": bool(b), "signed_in": bool(b) and antigravity_signed_in(), "binary": b}


def start(task: str, *, workdir: str, model: str = "", mcp_servers: dict | None = None) -> tuple[Proc, dict]:
    exe = find_bin(BINS)
    if not exe:
        raise WorkerUnavailable(ID, "not installed", "install the Antigravity CLI (agy) and sign in with Google")
    if os.name != "nt" and not antigravity_signed_in():
        raise WorkerUnavailable(ID, "not signed in", SIGNIN)
    target = model or DEFAULT_MODEL
    cmd = [exe, *(["--model", target] if target else []), "--input-format", "stream-json", "--output-format", "stream-json",
           "--dangerously-skip-permissions"]
    turn = json.dumps({"event": "user", "message": {"content": task}}) + "\n"
    return Proc(cmd, workdir, stdin_text=turn), {"model": target}


def collect(proc: Proc, ctx: dict, note: Note, model: str = "") -> WorkerResult:
    parts, final, tools = [], "", []
    for line in proc.lines():
        try:
            data = json.loads(line)
        except ValueError:
            continue
        kind = data.get("event")
        if kind == "step_update":
            step = data.get("step_update") or {}
            if step.get("step_type") == "agent_response" and step.get("text_delta"):
                parts.append(str(step["text_delta"]))
            elif step.get("step_type") == "tool" and step.get("state") == "ACTIVE":
                info = step.get("tool_info") or {}
                t = {"name": info.get("name") or step.get("tool_name") or "tool", "args": info.get("args") or info.get("input") or ""}
                tools.append(t)
                note("tool", t)
        elif kind == "result":
            final = str((data.get("result") or {}).get("response") or "")
    code, _, err = proc.finish()
    if proc.stopped:
        return WorkerResult("", ID, ctx["model"], ok=False, ms=proc.ms, tools=tools)
    text = "".join(parts).strip() or final.strip()
    if code not in (0, None) and not text:
        fail(ID, err or f"exit {code}", SIGNIN, "it resets on your Google plan's schedule")
    return WorkerResult(text, ID, ctx["model"] or "antigravity (your Google plan)", ms=proc.ms, tools=tools)
