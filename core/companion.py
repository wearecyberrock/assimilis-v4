"""Roamies Companion hub: shared memory/voice delegation, live SSE actions, and floating window launch."""
from __future__ import annotations

import asyncio
import os
import subprocess
import threading
import time
from collections import deque
from typing import Any

from core import paths
from core.brain_pool.pool import Policy
from core.hands import cdp, win_launch

VALID_ACTS = ("say", "think", "act", "follow", "draw", "clear_ink", "mood", "speak", "stop")


class CompanionHub:
    """Coordinates the Roamies floating desktop sidekick with Assimilis's engine, vault, and voice."""

    def __init__(self, state):
        self.state = state
        self._lock = threading.RLock()
        self._seq = 0
        self._events: deque[dict[str, Any]] = deque(maxlen=120)
        self._history: deque[dict[str, Any]] = deque(maxlen=40)
        self.follow_mouse: bool = True
        self.mood: str = "idle"
        self.voice_persona: str = "roamie"

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "ok": True, "role": "companion", "voice_persona": self.voice_persona,
                "follow_mouse": self.follow_mouse, "mood": self.mood, "seq": self._seq,
                "memory_facts": len(self.state.vault.facts()),
                "recent": list(self._history)[-10:],
            }

    def emit(self, kind: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        if kind not in VALID_ACTS:
            raise ValueError(f"unknown companion action '{kind}' (one of {', '.join(VALID_ACTS)})")
        data = dict(payload or {})
        with self._lock:
            if kind == "follow" and "enabled" in data:
                self.follow_mouse = bool(data["enabled"])
            elif kind == "mood" and data.get("mood"):
                self.mood = str(data["mood"])
            self._seq += 1
            ev = {"seq": self._seq, "ts": int(time.time()), "kind": kind, "payload": data}
            self._events.append(ev)
            return ev

    def events_since(self, last_seq: int) -> list[dict[str, Any]]:
        with self._lock:
            return [e for e in self._events if e["seq"] > last_seq]

    async def delegate(self, task: str, *, owner: str | None = None, speak: bool = True,
                       remember: bool = False, toolsets: list[str] | None = None,
                       session_id: str | None = None, policy: dict | None = None) -> dict[str, Any]:
        """Delegate a task or message to the Roamies Companion agent (shared Hermes + Vault + Brain Pool + Voice)."""
        prompt = str(task or "").strip()
        if not prompt:
            raise ValueError("task/message is required")
        self.emit("think", {"text": prompt[:140]})
        self.emit("act", {"name": "wave"})
        res = await self.state.seam.arun(
            prompt, role="companion", owner=owner, toolsets=toolsets,
            session_id=session_id, policy=Policy.from_dict(policy))
        reply = res.text or res.error or "Done."
        if remember and res.ok:
            self.state.vault.remember(f"[Companion] {prompt[:160]} -> {reply[:240]}", owner=res.owner, tags=["companion"])
        self.emit("say", {"text": reply, "speak": bool(speak), "persona": self.voice_persona, "ok": res.ok})
        self.emit("act", {"name": "hype" if res.ok else "shrug"})
        entry = {"ts": int(time.time()), "task": prompt, "text": reply, "ok": res.ok,
                 "owner": res.owner, "session_id": res.session_id, "cost": res.cost}
        with self._lock:
            self._history.append(entry)
        return {"ok": res.ok, "text": reply, "error": res.error, "role": "companion",
                "voice_persona": self.voice_persona, "session_id": res.session_id,
                "owner": res.owner, "cost": res.cost, "routes": res.routes}

    def launch_float(self, port: int | None = None) -> dict[str, Any]:
        """Launch the compact Always-on-Top Roamies floating sidekick window outside the main browser."""
        p = int(port or os.environ.get("ASSIMILIS_PORT", "8780"))
        url = f"http://127.0.0.1:{p}/companion?float=1"

        if os.name == "nt":
            ps1 = paths.ROOT / "scripts" / "launch_companion.ps1"
            if ps1.is_file():
                args = f'-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{ps1}" -Port {p}'
                if win_launch.win32_explorer_launch("powershell.exe", args, str(paths.ROOT), show_cmd=0):
                    return {"ok": True, "url": url, "method": "explorer_com_ps1"}
                subprocess.Popen(
                    ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                     "-File", str(ps1), "-Port", str(p)],
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    close_fds=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                return {"ok": True, "url": url, "method": "powershell_ps1"}

        exe = cdp.find_browser()
        if not exe:
            return {"ok": False, "url": url, "error": "No Chrome/Edge/Chromium found; open the URL manually or run Assimilis Companion.vbs"}
        profile = paths.sub("companion-app-profile")
        argv = [exe, f"--app={url}", f"--user-data-dir={profile}", "--window-size=430,560",
                "--no-first-run", "--no-default-browser-check", "--proxy-bypass-list=127.0.0.1;localhost",
                "--class=AssimilisCompanion"]
        env = {k: v for k, v in os.environ.items() if k.lower() not in ("http_proxy", "https_proxy", "all_proxy")}
        win_launch.spawn_detached_browser(argv, headless=False, env=env)
        return {"ok": True, "url": url, "method": "browser_app", "browser": exe}
