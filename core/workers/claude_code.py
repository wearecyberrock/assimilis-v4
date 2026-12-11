"""Claude Code, headless (`claude -p`), on the owner's own Claude plan. Edits stay in the job folder.

From the donor's server/api/agent_runtimes.py run_claude_code; the hub MCP and vault MCP config are dropped (Assimilis
v4 exposes its tools through mcp/ when that is on, passed in as `mcp_servers`).
"""
from __future__ import annotations

import json
import os
import re
import tempfile

from core.workers.base import Note, Proc, WorkerResult, WorkerUnavailable, claude_signed_in, fail, find_bin

ID, LABEL, BINS = "claude_code", "Claude Code", ["claude"]
SIGNIN = "run `claude` once and sign in with /login"
SIGNED_OUT = re.compile(r"(not logged in|please run /login|invalid api key|authentication_error|oauth token has expired)", re.I)


def status() -> dict:
    b = find_bin(BINS)
    return {"id": ID, "label": LABEL, "installed": bool(b), "signed_in": bool(b) and claude_signed_in(), "binary": b}


def start(task: str, *, workdir: str, model: str = "", mcp_servers: dict | None = None) -> tuple[Proc, dict]:
    exe = find_bin(BINS)
    if not exe:
        raise WorkerUnavailable(ID, "not installed", "npm i -g @anthropic-ai/claude-code, then run `claude` to sign in")
    cmd = [exe, "-p", task, "--output-format", "json", "--permission-mode", "acceptEdits"]
    ctx: dict = {}
    if mcp_servers:
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as fh:
            json.dump({"mcpServers": mcp_servers}, fh)
        ctx["mcp_file"] = fh.name
        cmd += ["--mcp-config", fh.name, "--allowedTools", ",".join(f"mcp__{n}" for n in mcp_servers)]
    if model:
        cmd += ["--model", model]
    return Proc(cmd, workdir), ctx


def collect(proc: Proc, ctx: dict, note: Note, model: str = "") -> WorkerResult:
    code, out, err = proc.finish()
    if ctx.get("mcp_file"):
        try:
            os.unlink(ctx["mcp_file"])
        except OSError:
            pass  # a temp file left behind is harmless
    if proc.stopped:
        return WorkerResult("", ID, model, ok=False, ms=proc.ms)
    text, is_err = "", False
    try:
        data = json.loads(out.strip().splitlines()[-1]) if out.strip() else {}
        text, is_err = str(data.get("result") or "").strip(), bool(data.get("is_error"))
    except ValueError:
        text = out.strip()
    if is_err or (code != 0 and not text) or SIGNED_OUT.search(text):
        fail(ID, text or err or out, SIGNIN, "it resets on your Claude plan's schedule")
    return WorkerResult(text, ID, model or "claude (your plan)", ms=proc.ms)

