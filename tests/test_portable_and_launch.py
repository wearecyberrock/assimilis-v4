"""Tests for Windows detached visible Chrome launch (Explorer COM + Job breakaway) and zero-rebuild portable zip export."""
from __future__ import annotations

import subprocess
import types
import zipfile
from pathlib import Path

from core.hands import win_launch
from scripts.export_portable import export_portable

ROOT = Path(__file__).resolve().parent.parent


def test_explorer_com_script_uses_ishellwindows_and_shellexecute():
    ps = win_launch._EXPLORER_LAUNCH_PS
    assert "IShellWindows" in ps
    assert "IShellDispatch2" in ps
    assert "ShellExecute" in ps
    assert "FindWindowSW" in ps


def test_windows_visible_chrome_prefers_explorer_com_then_breakaway_fallback(monkeypatch):
    explorer_calls: list[tuple] = []
    popen_calls: list[tuple] = []

    class FakeStartupInfo:
        def __init__(self):
            self.dwFlags = 0
            self.wShowWindow = 0

    fake_os = types.SimpleNamespace(name="nt", environ={})
    monkeypatch.setattr(win_launch, "os", fake_os)
    monkeypatch.setattr(subprocess, "STARTUPINFO", FakeStartupInfo, raising=False)
    monkeypatch.setattr(subprocess, "STARTF_USESHOWWINDOW", 1, raising=False)
    monkeypatch.setattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200, raising=False)
    monkeypatch.setattr(subprocess, "list2cmdline", lambda args: " ".join(args), raising=False)

    # Case 1: visible Chrome succeeds via out-of-process explorer.exe COM (Popen is NOT called)
    monkeypatch.setattr(win_launch, "win32_explorer_launch", lambda exe, args, cwd, show_cmd=1: (explorer_calls.append((exe, args, show_cmd)), True)[1])
    monkeypatch.setattr(subprocess, "Popen", lambda argv, **kw: popen_calls.append((argv, kw)))

    win_launch.spawn_detached_browser(["C:\\Chrome\\chrome.exe", "--remote-debugging-port=9229"], headless=False, env={})
    assert len(explorer_calls) == 1 and explorer_calls[0][2] == 1
    assert not popen_calls

    # Case 2: Explorer COM fails -> falls back to Popen with DEVNULL, close_fds=True, CREATE_BREAKAWAY_FROM_JOB | CREATE_NEW_PROCESS_GROUP
    monkeypatch.setattr(win_launch, "win32_explorer_launch", lambda *a, **kw: False)
    win_launch.spawn_detached_browser(["C:\\Chrome\\chrome.exe", "--remote-debugging-port=9229"], headless=False, env={"A": "1"})
    assert len(popen_calls) == 1
    _, kw = popen_calls[0]
    assert kw["stdin"] == subprocess.DEVNULL and kw["stdout"] == subprocess.DEVNULL and kw["stderr"] == subprocess.DEVNULL
    assert kw["close_fds"] is True
    assert kw["creationflags"] == (win_launch.CREATE_BREAKAWAY_FROM_JOB | 0x200)
    assert kw["startupinfo"].wShowWindow == 1

    # Case 3: CREATE_BREAKAWAY_FROM_JOB raises PermissionError -> falls back cleanly to CREATE_NEW_PROCESS_GROUP
    attempts: list[int] = []

    def flaky_popen(argv, **kw):
        attempts.append(kw["creationflags"])
        if kw["creationflags"] & win_launch.CREATE_BREAKAWAY_FROM_JOB:
            raise PermissionError("job forbids breakaway")
        return None

    monkeypatch.setattr(subprocess, "Popen", flaky_popen)
    win_launch.spawn_detached_browser(["C:\\Chrome\\chrome.exe"], headless=True, env={})
    assert attempts == [win_launch.CREATE_BREAKAWAY_FROM_JOB | 0x200, 0x200]


def test_export_portable_excludes_data_venv_secrets_and_caches(tmp_path):
    src = tmp_path / "repo"
    (src / "core").mkdir(parents=True)
    (src / "core" / "app.py").write_text("print('ok')\n", "utf-8")
    (src / "start.sh").write_text("#!/usr/bin/env bash\necho ok\n", "utf-8")
    (src / "start.ps1").write_text("Write-Host ok\n", "utf-8")
    (src / "start.bat").write_text("@echo off\n", "utf-8")
    # Excluded dirs/files
    (src / "data").mkdir()
    (src / "data" / "server.token").write_text("secret-token", "utf-8")
    (src / ".venv" / "bin").mkdir(parents=True)
    (src / ".venv" / "bin" / "python").write_text("fake", "utf-8")
    (src / "core" / "__pycache__").mkdir()
    (src / "core" / "__pycache__" / "app.cpython-314.pyc").write_bytes(b"pyc")
    (src / ".env").write_text("API_KEY=secret", "utf-8")
    (src / "secrets.json").write_text('{"k":"v"}', "utf-8")
    (src / "private.key").write_text("KEY", "utf-8")

    out_zip = tmp_path / "out" / "assimilis-portable.zip"
    res = export_portable(src, out_zip)
    assert res["ok"] and out_zip.is_file()

    with zipfile.ZipFile(out_zip) as zf:
        names = set(zf.namelist())
        assert "assimilis-v4/core/app.py" in names
        assert "assimilis-v4/start.sh" in names
        assert "assimilis-v4/start.ps1" in names
        assert "assimilis-v4/start.bat" in names
        for forbidden in ("data/", ".venv/", "__pycache__", ".env", "secrets.json", "private.key", ".pyc"):
            assert not any(forbidden in n for n in names), f"forbidden item leaked into zip: {forbidden} in {names}"
        # start.sh preserves executable bit
        sh_info = zf.getinfo("assimilis-v4/start.sh")
        assert (sh_info.external_attr >> 16) & 0o111


def test_launchers_syntax_and_real_repo_export(tmp_path):
    # Shell syntax check on start.sh
    chk = subprocess.run(["bash", "-n", str(ROOT / "start.sh")], capture_output=True, text=True, check=False)
    assert chk.returncode == 0, chk.stderr
    # PowerShell and batch launchers reference mcp\server.py and cli.py cleanly
    ps1 = (ROOT / "start.ps1").read_text("utf-8")
    bat = (ROOT / "start.bat").read_text("utf-8")
    assert r"mcp\server.py" in ps1 and "cli.py" in ps1 and "start.ps1" in bat
    # Export real repo cleanly
    out_zip = tmp_path / "real-portable.zip"
    res = export_portable(ROOT, out_zip)
    assert res["ok"] and res["files"] > 20
    with zipfile.ZipFile(out_zip) as zf:
        names = set(zf.namelist())
        assert "assimilis-v4/mcp/server.py" in names and "assimilis-v4/cli.py" in names
        assert not any("/data/" in n or "/.venv/" in n or "__pycache__" in n for n in names)
