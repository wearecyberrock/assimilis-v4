"""CLI workers with stand-in binaries: each fake CLI behaves like the real one's headless mode (claude -p JSON,
codex exec --output-last-message, agy stream-json), so these run on any machine without the owner's plans."""
import json
import os
import stat
import sys
import textwrap
import threading
import time

import pytest

from core import workers
from core.workers.base import WorkerUnavailable


def fake(tmp_path, monkeypatch, name, body, env_name=None):
    p = tmp_path / "bin" / name
    p.parent.mkdir(exist_ok=True)
    p.write_text(f"#!{sys.executable}\nimport sys, json, os, time\n" + textwrap.dedent(body))
    p.chmod(p.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setenv(env_name or f"ASSIMILIS_{name.upper()}_BIN", str(p))
    return p


@pytest.fixture
def signed_in(monkeypatch, tmp_path):
    home = tmp_path / "home"
    (home / ".claude").mkdir(parents=True)
    (home / ".claude" / ".credentials.json").write_text(json.dumps({"claudeAiOauth": {"accessToken": "x"}}))
    (home / ".codex").mkdir()
    (home / ".codex" / "auth.json").write_text("{}")
    (home / ".gemini" / "antigravity-cli").mkdir(parents=True)
    (home / ".gemini" / "antigravity-cli" / "antigravity-oauth-token").write_text("t")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    return home


def test_claude_code_runs_headless_in_the_job_folder(tmp_path, monkeypatch, signed_in):
    fake(tmp_path, monkeypatch, "claude", """
        open("made.txt", "w").write("hi")
        print(json.dumps({"result": "wrote made.txt in " + os.getcwd(), "is_error": False}))
    """)
    r = workers.run("claude_code", "make a file", workdir=str(tmp_path))
    assert r.ok and r.text.startswith("wrote made.txt") and (tmp_path / "made.txt").read_text() == "hi"
    assert [s["state"] for s in workers.status() if s["id"] == "claude_code"] == ["ready"]


def test_a_signed_out_cli_says_what_fixes_it(tmp_path, monkeypatch, signed_in):
    fake(tmp_path, monkeypatch, "claude", """
        print(json.dumps({"result": "Not logged in. Please run /login", "is_error": True})); sys.exit(1)
    """)
    with pytest.raises(WorkerUnavailable) as e:
        workers.run("claude_code", "x", workdir=str(tmp_path))
    assert e.value.reason == "not signed in" and "/login" in e.value.need


def test_codex_reads_its_last_message_and_local_models_use_oss(tmp_path, monkeypatch, signed_in):
    fake(tmp_path, monkeypatch, "codex", """
        a = sys.argv
        out = a[a.index("--output-last-message") + 1]
        open(out, "w").write("done: " + " ".join(x for x in a if x in ("--oss", "ollama", "qwen")) + " " + os.environ.get("CODEX_OSS_BASE_URL", ""))
    """)
    assert workers.run("codex", "fix it", workdir=str(tmp_path)).text == "done:"
    r = workers.run("codex", "fix it", workdir=str(tmp_path), model="@ollama:qwen")
    assert r.text == "done: --oss ollama qwen http://127.0.0.1:11434/v1" and r.model == "local ollama:qwen"


def test_antigravity_streams_tool_steps_live(tmp_path, monkeypatch, signed_in):
    fake(tmp_path, monkeypatch, "agy", """
        turn = json.loads(sys.stdin.readline())
        print(json.dumps({"event": "step_update", "step_update": {"step_type": "tool", "state": "ACTIVE", "tool_info": {"name": "read_file", "args": "a.txt"}}}), flush=True)
        print(json.dumps({"event": "step_update", "step_update": {"step_type": "agent_response", "text_delta": "got: "}}), flush=True)
        print(json.dumps({"event": "step_update", "step_update": {"step_type": "agent_response", "text_delta": turn["message"]["content"]}}), flush=True)
    """)
    seen = []
    r = workers.run("antigravity", "hello", workdir=str(tmp_path), note=lambda k, d: seen.append((k, d["name"])))
    assert r.text == "got: hello" and seen == [("tool", "read_file")] and r.tools[0]["args"] == "a.txt"


def test_stop_kills_a_running_cli(tmp_path, monkeypatch, signed_in):
    fake(tmp_path, monkeypatch, "claude", "time.sleep(30)\n")
    threading.Timer(0.5, workers.stop, args=("job-x", "stopped by the owner")).start()
    t0 = time.monotonic()
    r = workers.run("claude_code", "slow", workdir=str(tmp_path), key="job-x")
    assert not r.ok and time.monotonic() - t0 < 10


def test_a_switched_off_worker_is_never_loaded(tmp_path, monkeypatch, signed_in):
    workers.set_flag("codex", False)
    assert [s["state"] for s in workers.status() if s["id"] == "codex"] == ["off"]
    with pytest.raises(WorkerUnavailable, match="switched off"):
        workers.run("codex", "x", workdir=str(tmp_path))
    workers.set_flag("codex", True)


def test_a_missing_cli_is_reported(tmp_path, monkeypatch, signed_in):
    monkeypatch.setenv("PATH", str(tmp_path / "empty"))
    monkeypatch.delenv("ASSIMILIS_AGY_BIN", raising=False)
    monkeypatch.setattr("core.workers.base.Path.home", lambda: tmp_path / "nohome")
    assert [s["state"] for s in workers.status() if s["id"] == "antigravity"] == ["missing"]
