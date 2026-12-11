"""OpenAI Codex, headless (`codex exec`), on the owner's ChatGPT plan, or on a local model (Ollama / LM Studio, Codex's
--oss mode, no plan needed). Writes stay in the job folder.

From the donor's server/api/agent_runtimes.py run_codex and local_model. The donor's fallback to a pooled OAuth account
is not copied: when Codex cannot run, the job runner falls back to Hermes on the Brain Pool, which has its own Codex
OAuth adapter.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
from pathlib import Path

from core.workers.base import Note, Proc, WorkerResult, WorkerUnavailable, codex_signed_in, fail, find_bin

ID, LABEL, BINS = "codex", "Codex", ["codex"]
LOCAL_URL = {"ollama": "http://127.0.0.1:11434/v1", "lmstudio": "http://127.0.0.1:1234/v1"}


def status() -> dict:
    b = find_bin(BINS)
    return {"id": ID, "label": LABEL, "installed": bool(b), "signed_in": bool(b) and codex_signed_in(), "binary": b}


def local_model(model: str) -> tuple[str, str]:
    """('ollama' | 'lmstudio', name) for a local model id (@ollama:llama3.2, lmstudio:qwen), else ('', '')."""
    m = re.match(r"^@?(ollama|lmstudio|lm-studio):(.+)$", str(model or "").strip(), re.I)
    return (m.group(1).lower().replace("lm-studio", "lmstudio"), m.group(2)) if m else ("", "")


def start(task: str, *, workdir: str, model: str = "", mcp_servers: dict | None = None) -> tuple[Proc, dict]:
    exe = find_bin(BINS)
    if not exe:
        raise WorkerUnavailable(ID, "not installed", "npm i -g @openai/codex, then run `codex login`")
    out_file = Path(tempfile.mkdtemp(prefix="asm-codex-")) / "last.txt"
    cmd = [exe, "exec", "--skip-git-repo-check", "--sandbox", "workspace-write", "-C", workdir,
           "--output-last-message", str(out_file)]
    for name, spec in (mcp_servers or {}).items():
        cmd += ["-c", f"mcp_servers.{name}.command={json.dumps(spec['command'])}",
                "-c", f"mcp_servers.{name}.args={json.dumps(spec.get('args', []))}"]
        for k, v in (spec.get("env") or {}).items():
            cmd += ["-c", f"mcp_servers.{name}.env.{k}={json.dumps(v)}"]
    env = dict(os.environ)
    provider, local = local_model(model)
    if provider:
        cmd += ["--oss", "--local-provider", provider, "-m", local]
        env["CODEX_OSS_BASE_URL"] = os.environ.get(f"ASSIMILIS_{provider.upper()}_URL", LOCAL_URL[provider])
    elif model:
        cmd += ["-m", model]
    cmd.append(task)
    return Proc(cmd, workdir, env), {"out_file": out_file, "local": provider}


def collect(proc: Proc, ctx: dict, note: Note, model: str = "") -> WorkerResult:
    code, out, err = proc.finish()
    try:
        text = ctx["out_file"].read_text("utf-8").strip()
    except OSError:
        text = ""
    shutil.rmtree(ctx["out_file"].parent, ignore_errors=True)
    if proc.stopped:
        return WorkerResult("", ID, model, ok=False, ms=proc.ms)
    if code != 0 and not text:
        fail(ID, err or out, "run `codex login`", "it resets on your ChatGPT plan's schedule")
    return WorkerResult(text or out.strip()[-4000:], ID, model or ("local " + ctx["local"] if ctx["local"] else "codex (your plan)"),
                        ms=proc.ms)
