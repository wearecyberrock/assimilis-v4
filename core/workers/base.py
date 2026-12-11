"""What every CLI worker shares: finding the binary, checking sign-in, running it headless with a timeout and a stop.

Adapted from the donor's server/api/cli_engines.py (find_bin, detection cache) and server/api/agent_runtimes.py
(_run_cli, AgentUnavailable, USAGE_LIMIT_RE). Nothing here installs or signs in anything: the CLIs are the owner's
own tools on the owner's own plans; detection only looks for the binary and its sign-in file.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from core import paths

TIMEOUT_S = int(os.environ.get("ASSIMILIS_WORKER_TIMEOUT", "1500"))  # 25 minutes for one coding CLI run
USAGE_LIMIT_RE = re.compile(r"(usage limit|rate limit|quota|limit reached|too many requests|hit your limit|429)", re.I)
SIGNIN_RE = re.compile(r"(not logged in|please run /login|log ?in|sign ?in|auth|credential|oauth)", re.I)
Note = Callable[[str, dict], None]  # note(kind, data): "tool" {name, args} | "text" {delta}


class WorkerUnavailable(RuntimeError):
    """The worker cannot run here (not installed, not signed in, out of quota). `need` says what fixes it."""

    def __init__(self, worker: str, reason: str, need: str = ""):
        super().__init__(f"{worker}: {reason}" + (f" ({need})" if need else ""))
        self.worker, self.reason, self.need = worker, reason, need


@dataclass
class WorkerResult:
    text: str
    worker: str
    model: str
    ok: bool = True
    ms: int = 0
    tools: list[dict] = field(default_factory=list)
    error: str | None = None


def find_bin(names: list[str]) -> str:
    """The executable for one of `names`: $ASSIMILIS_<NAME>_BIN, PATH, then the usual user folders."""
    home, is_win = Path.home(), os.name == "nt"
    suffixes = (".exe", ".cmd", ".bat", "") if is_win else ("",)
    extra = [paths.ROOT / ".tools" / "antigravity", home / ".local" / "bin", Path("/usr/local/bin"), home / ".npm-global" / "bin"]
    if is_win:
        for env_name, sub in (("APPDATA", "npm"), ("LOCALAPPDATA", "agy/bin"), ("LOCALAPPDATA", "Programs/Antigravity/bin")):
            if os.environ.get(env_name):
                extra.insert(0, Path(os.environ[env_name]) / sub)
    for name in names:
        env = os.environ.get(f"ASSIMILIS_{name.upper()}_BIN", "").strip()
        if env and Path(env).is_file():
            return env
        found = shutil.which(name)
        if found:
            return found
        for d in extra:
            for suf in suffixes:
                cand = d / (name + suf)
                if cand.is_file() and (is_win or os.access(cand, os.X_OK)):
                    return str(cand)
    return ""


def claude_signed_in() -> bool:
    """Claude Code has real OAuth tokens (not just empty mcpOAuth entries), or an API key is set."""
    cred = Path.home() / ".claude" / ".credentials.json"
    try:
        data = json.loads(cred.read_text("utf-8"))
        oa = data.get("claudeAiOauth") if isinstance(data, dict) else None
        if (isinstance(oa, dict) and (oa.get("accessToken") or oa.get("refreshToken"))) or data.get("apiKey"):
            return True
    except (OSError, ValueError, AttributeError):
        pass
    return bool(os.environ.get("ANTHROPIC_API_KEY", "").strip())


def codex_signed_in() -> bool:
    return (Path.home() / ".codex" / "auth.json").is_file() or bool(os.environ.get("OPENAI_API_KEY", "").strip())


def antigravity_signed_in() -> bool:
    g = Path.home() / ".gemini"
    return (g / "antigravity-cli" / "antigravity-oauth-token").is_file() or (g / "google_accounts.json").is_file()


class Proc:
    """One running CLI. `stop()` kills it from another thread (a job's Stop button, a budget, a loop)."""

    def __init__(self, cmd: list[str], cwd: str, env: dict | None = None, stdin_text: str | None = None):
        kw: dict = {"cwd": cwd, "env": env or dict(os.environ), "stdout": subprocess.PIPE, "stderr": subprocess.PIPE,
                    "stdin": subprocess.PIPE if stdin_text is not None else subprocess.DEVNULL,
                    "text": True, "encoding": "utf-8", "errors": "replace", "bufsize": 1}
        if os.name == "nt":
            kw["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        self.t0 = time.monotonic()
        self.p = subprocess.Popen(cmd, **kw)
        self.stopped: str | None = None
        self._timer = threading.Timer(TIMEOUT_S, self.stop, args=("timed out",))
        self._timer.daemon = True
        self._timer.start()
        if stdin_text is not None:
            self.p.stdin.write(stdin_text)
            self.p.stdin.close()

    def lines(self):
        yield from self.p.stdout

    def finish(self) -> tuple[int, str, str]:
        try:
            out, err = self.p.communicate(timeout=30)
        except (subprocess.TimeoutExpired, ValueError):  # ValueError: stdout already consumed by lines()
            out, err = "", (self.p.stderr.read() if self.p.stderr else "")
        finally:
            self._timer.cancel()
            if self.p.poll() is None:
                self.p.kill()
        return self.p.wait(), out or "", err or ""

    def stop(self, reason: str = "stopped") -> None:
        self.stopped = reason
        if self.p.poll() is None:
            self.p.kill()

    @property
    def ms(self) -> int:
        return int((time.monotonic() - self.t0) * 1000)


def fail(worker: str, msg: str, need_signin: str, need_quota: str):
    """Turn a CLI's error text into WorkerUnavailable (sign-in, quota) or a plain RuntimeError."""
    msg = msg.strip()[-400:]
    if USAGE_LIMIT_RE.search(msg):
        raise WorkerUnavailable(worker, "usage limit reached", need_quota)
    if SIGNIN_RE.search(msg):
        raise WorkerUnavailable(worker, "not signed in", need_signin)
    raise RuntimeError(f"{worker} failed: {msg or 'unknown error'}")
