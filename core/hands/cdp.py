"""PC Hands, part 1: the owner's real Chrome/Edge over the DevTools protocol. Standard library only.

Copied from the donor's scripts/assimilis_pc.py (find_browser, _CDPWebSocket, _cdp_get_json, _close_browser,
ensure_browser, _eval_js, _wait_ready). Changes: the profile lives in Assimilis's data folder, the Windows Explorer
launch path is dropped (a plain detached Popen is used everywhere), and the browser starts headless unless asked.
"""
from __future__ import annotations

import base64
import json
import os
import shutil
import socket
import struct
import subprocess
import time
import urllib.request
from urllib.parse import urlparse

from core import paths

DEFAULT_PORT = int(os.environ.get("ASSIMILIS_CDP_PORT", "9229"))
NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def find_browser() -> str | None:
    env_bin = os.environ.get("ASSIMILIS_CHROMIUM", "").strip()
    if env_bin and os.path.isfile(env_bin):
        return env_bin
    if os.name == "nt":
        pf = os.environ.get("ProgramFiles", r"C:\Program Files")
        pfx86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
        local = os.environ.get("LOCALAPPDATA", "")
        cands = [
            os.path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(pfx86, "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(local, "Google", "Chrome", "Application", "chrome.exe") if local else "",
            os.path.join(pfx86, "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        ]
        for c in cands:
            if c and os.path.isfile(c):
                return c
    else:
        for c in (
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
        ):
            if os.path.isfile(c):
                return c
    for name in ("chrome", "google-chrome", "msedge", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            return found
    return None



class CDPWebSocket:
    """Minimal RFC 6455 WebSocket client for Chrome DevTools Protocol (stdlib only)."""

    def __init__(self, ws_url: str, timeout: float = 15.0):
        u = urlparse(ws_url)
        self.sock = socket.create_connection((u.hostname or "127.0.0.1", u.port or 80), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        path = (u.path or "/") + (("?" + u.query) if u.query else "")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {u.hostname}:{u.port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode("utf-8"))
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("CDP WebSocket closed during handshake")
            head += chunk
        if b" 101 " not in head.split(b"\r\n", 1)[0]:
            raise RuntimeError(f"CDP WebSocket refused: {head[:200]!r}")
        self.buf = head.split(b"\r\n\r\n", 1)[1]
        self._seq = 0

    def _send(self, text: str) -> None:
        data = text.encode("utf-8")
        n = len(data)
        frame = bytearray([0x81])
        if n < 126:
            frame.append(0x80 | n)
        elif n < 65536:
            frame.append(0x80 | 126)
            frame.extend(struct.pack(">H", n))
        else:
            frame.append(0x80 | 127)
            frame.extend(struct.pack(">Q", n))
        mask = os.urandom(4)
        frame.extend(mask)
        frame.extend(bytes(b ^ mask[i & 3] for i, b in enumerate(data)))
        self.sock.sendall(bytes(frame))

    def _read_exact(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise RuntimeError("CDP WebSocket closed unexpectedly")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _recv_text(self) -> str:
        parts: list[bytes] = []
        while True:
            b1, b2 = self._read_exact(2)
            op = b1 & 0x0F
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack(">H", self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack(">Q", self._read_exact(8))[0]
            if b2 & 0x80:
                mask = self._read_exact(4)
                payload = bytes(b ^ mask[i & 3] for i, b in enumerate(self._read_exact(length)))
            else:
                payload = self._read_exact(length)
            if op == 0x8:
                raise RuntimeError("CDP WebSocket closed by browser")
            if op == 0x9:
                continue
            if op in (0x0, 0x1, 0x2):
                parts.append(payload)
                if b1 & 0x80:
                    return b"".join(parts).decode("utf-8", errors="replace")

    def call(self, method: str, params: dict | None = None) -> dict:
        self._seq += 1
        cid = self._seq
        self._send(json.dumps({"id": cid, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self._recv_text())
            if msg.get("id") == cid:
                if "error" in msg:
                    raise RuntimeError(f"CDP {method} error: {msg['error']}")
                return msg.get("result") or {}

    def close(self) -> None:
        try:
            self.sock.close()
        except OSError:
            pass


def _cdp_get_json(port: int, path: str, timeout: float = 2.0):
    with NO_PROXY_OPENER.open(f"http://127.0.0.1:{port}{path}", timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def close_browser(port: int = DEFAULT_PORT) -> bool:
    try:
        ws_url = _cdp_get_json(port, "/json/version", timeout=1.5).get("webSocketDebuggerUrl")
        if ws_url:
            ws = CDPWebSocket(ws_url, timeout=5.0)
            ws.call("Browser.close")
            ws.close()
            time.sleep(0.4)
            return True
    except (OSError, RuntimeError, ValueError):
        pass  # nothing listening: already closed
    return False


def page_target(port: int = DEFAULT_PORT) -> dict | None:
    """The first page tab of the browser on `port`, or None when no Assimilis browser is running."""
    try:
        targets = _cdp_get_json(port, "/json/list", timeout=1.2)
    except (OSError, ValueError):
        return None
    pages = [t for t in targets if t.get("type") == "page" and t.get("webSocketDebuggerUrl")]
    return pages[0] if pages else None


def is_headless_running(port: int = DEFAULT_PORT) -> bool:
    try:
        ua = str(_cdp_get_json(port, "/json/version", timeout=1.2).get("User-Agent") or "")
        return "HeadlessChrome" in ua
    except (OSError, ValueError):
        return False


def ensure_browser(port: int = DEFAULT_PORT, *, headless: bool = True) -> dict:
    """Connect to the running Assimilis browser on `port`, or launch one detached on its own profile."""
    from core.hands.win_launch import spawn_detached_browser

    found = page_target(port)
    if found:
        if not headless and is_headless_running(port):
            close_browser(port)  # upgrade headless instance to a visible desktop window
        else:
            return found
    exe = find_browser()
    if not exe:
        raise RuntimeError("No Chrome, Edge or Chromium found on this machine (set ASSIMILIS_CHROMIUM).")
    profile = paths.sub("pc", "chrome-profile")
    argv = [exe, f"--remote-debugging-port={port}", f"--user-data-dir={profile}", "--no-first-run",
            "--no-default-browser-check", "--disable-background-networking", "--disable-features=Translate",
            "--window-size=1280,820"]
    if headless:
        argv += ["--headless=new", "--no-sandbox"] if os.name != "nt" and os.geteuid() == 0 else ["--headless=new"]
    argv.append("about:blank")
    env = {k: v for k, v in os.environ.items() if k.lower() not in ("http_proxy", "https_proxy", "all_proxy")}
    if os.name != "nt":
        for k in ("TMPDIR", "TMP", "TEMP"):
            if k in env and (len(env[k]) > 48 or not os.path.isdir(env[k])):
                env.pop(k, None)
    spawn_detached_browser(argv, headless=headless, env=env)
    deadline = time.time() + 18.0
    while time.time() < deadline:
        found = page_target(port)
        if found:
            return found
        time.sleep(0.2)
    raise RuntimeError(f"Browser launched ({exe}) but its DevTools port {port} did not answer.")


def eval_js(ws: "CDPWebSocket", expr: str):
    res = ws.call("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})
    if "exceptionDetails" in res:
        raise RuntimeError(f"JS exception: {res['exceptionDetails']}")
    return (res.get("result") or {}).get("value")


def wait_ready(ws: "CDPWebSocket", selector: str = "", timeout: float = 8.0) -> None:
    """Poll until the page (and `selector`, if given) is ready, instead of a blind sleep."""
    deadline = time.time() + max(0.5, timeout)
    sel = json.dumps(selector) if selector else "''"
    while time.time() < deadline:
        try:
            if eval_js(ws, f"(() => {{ const s = {sel}; if (s) return Boolean(document.querySelector(s));"
                           f" const r = document.readyState; return r === 'complete' || r === 'interactive'; }})()"):
                return
        except RuntimeError:
            pass  # navigation in progress: the context was replaced
        time.sleep(0.18)
