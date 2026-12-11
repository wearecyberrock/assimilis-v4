"""PC Hands, part 3: lightweight desktop actions (stdlib only, gated by data/hands.json `desktop` flag)."""
from __future__ import annotations

import json
import os
import platform
import shutil
import subprocess
import sys

from core import paths

ACTIONS = ("info", "open", "clipboard_get", "clipboard_set", "notify", "click", "type", "key")


def desktop_enabled() -> bool:
    try:
        return bool(json.loads((paths.data_dir() / "hands.json").read_text("utf-8")).get("desktop", True))
    except (OSError, ValueError):
        return True


def _run(argv: list[str], *, input_text: str | None = None, timeout: float = 8.0) -> tuple[int, str, str]:
    p = subprocess.run(argv, input=input_text, text=True, capture_output=True, timeout=timeout, check=False)
    return p.returncode, p.stdout, p.stderr


def desktop_act(action: str, **kw) -> dict:
    if not desktop_enabled():
        raise PermissionError("PC Hands (desktop) is switched off")
    if action not in ACTIONS:
        raise ValueError(f"unknown desktop action '{action}' (one of {', '.join(ACTIONS)})")
    sysname = platform.system().lower()

    if action == "info":
        tools = {t: bool(shutil.which(t)) for t in ("xdotool", "xclip", "xsel", "wl-copy", "notify-send", "osascript", "powershell")}
        return {"ok": True, "platform": sysname, "python": sys.version.split()[0], "display": os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY") or ("windows" if os.name == "nt" else ""), "tools": tools}

    if action == "open":
        target = str(kw.get("target") or kw.get("url") or kw.get("path") or "").strip()
        if not target:
            raise ValueError("target (or url/path) is required")
        if os.name == "nt":
            os.startfile(target)  # type: ignore[attr-defined]
        elif sysname == "darwin":
            subprocess.Popen(["open", target], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        else:
            opener = shutil.which("xdg-open")
            if not opener:
                return {"ok": False, "error": "xdg-open not found"}
            subprocess.Popen([opener, target], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        return {"ok": True, "opened": target}

    if action == "clipboard_get":
        cmd = (["powershell", "-NoProfile", "-Command", "Get-Clipboard"] if os.name == "nt"
               else ["pbpaste"] if sysname == "darwin"
               else (["wl-paste", "-n"] if shutil.which("wl-paste") else ["xclip", "-o", "-selection", "clipboard"] if shutil.which("xclip") else ["xsel", "-ob"] if shutil.which("xsel") else None))
        if not cmd:
            return {"ok": False, "error": "no clipboard utility found"}
        rc, out, err = _run(cmd)
        return {"ok": rc == 0, "text": out} if rc == 0 else {"ok": False, "error": err.strip() or f"exit {rc}"}

    if action == "clipboard_set":
        text = str(kw.get("text", ""))
        cmd = (["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value $input"] if os.name == "nt"
               else ["pbcopy"] if sysname == "darwin"
               else (["wl-copy"] if shutil.which("wl-copy") else ["xclip", "-i", "-selection", "clipboard"] if shutil.which("xclip") else ["xsel", "-ib"] if shutil.which("xsel") else None))
        if not cmd:
            return {"ok": False, "error": "no clipboard utility found"}
        rc, _, err = _run(cmd, input_text=text)
        return {"ok": rc == 0, "length": len(text)} if rc == 0 else {"ok": False, "error": err.strip() or f"exit {rc}"}

    if action == "notify":
        title, body = str(kw.get("title") or "Assimilis"), str(kw.get("text") or kw.get("body") or "")
        if sysname == "darwin" and shutil.which("osascript"):
            rc, _, err = _run(["osascript", "-e", f'display notification {json.dumps(body)} with title {json.dumps(title)}'])
            return {"ok": rc == 0} if rc == 0 else {"ok": False, "error": err.strip()}
        if shutil.which("notify-send"):
            rc, _, err = _run(["notify-send", title, body])
            return {"ok": rc == 0} if rc == 0 else {"ok": False, "error": err.strip()}
        return {"ok": False, "error": "no desktop notification utility available"}

    if action in ("click", "type", "key"):
        if shutil.which("xdotool"):
            if action == "click":
                x, y = int(kw.get("x", 0)), int(kw.get("y", 0))
                rc, _, err = _run(["xdotool", "mousemove", str(x), str(y), "click", str(int(kw.get("button", 1)))])
            elif action == "type":
                rc, _, err = _run(["xdotool", "type", "--delay", "12", "--", str(kw.get("text", ""))])
            else:
                rc, _, err = _run(["xdotool", "key", str(kw.get("key", "Return"))])
            return {"ok": rc == 0} if rc == 0 else {"ok": False, "error": err.strip()}
        return {"ok": False, "error": f"desktop '{action}' requires xdotool on Linux or native desktop helper"}
    return {"ok": False, "error": "unhandled action"}
