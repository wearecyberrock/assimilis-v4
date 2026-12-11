"""PC Hands, part 2: one browser session agents and the canvas share. Screenshots for the Live Browser card, and a
small set of actions (goto, click, type, key, scroll, back, text, links) that an agent or the owner can send.

Built on core/hands/cdp.py (copied from the donor's scripts/assimilis_pc.py). One DevTools connection is kept open
and guarded by a lock, so the canvas polling screenshots and an agent clicking never interleave half-messages.
"""
from __future__ import annotations

import base64
import json
import threading

from core.hands import cdp

KEYS = {"Enter": 13, "Tab": 9, "Escape": 27, "Backspace": 8, "ArrowDown": 40, "ArrowUp": 38, "ArrowLeft": 37, "ArrowRight": 39}
ACTIONS = ("goto", "click", "type", "key", "scroll", "back", "text", "links")


class Browser:
    def __init__(self, port: int | None = None):
        self.port = port or cdp.DEFAULT_PORT
        self._ws: cdp.CDPWebSocket | None = None
        self._lock = threading.Lock()

    # ---------- connection ----------
    def running(self) -> bool:
        return cdp.page_target(self.port) is not None

    def _conn(self, start: bool, headless: bool = True) -> cdp.CDPWebSocket | None:
        if self._ws is not None:
            return self._ws
        target = cdp.ensure_browser(self.port, headless=headless) if start else cdp.page_target(self.port)
        if target is None:
            return None
        self._ws = cdp.CDPWebSocket(target["webSocketDebuggerUrl"])
        self._ws.call("Page.enable")
        return self._ws

    def _call(self, fn, start: bool = False):
        """Run fn(ws) under the lock; one reconnect if the browser was restarted underneath us."""
        with self._lock:
            for attempt in (0, 1):
                ws = self._conn(start)
                if ws is None:
                    return None
                try:
                    return fn(ws)
                except (OSError, RuntimeError):
                    self._ws = None
                    ws.close()
                    if attempt:
                        raise

    def start(self, headless: bool = True) -> dict:
        with self._lock:
            if not headless and self._ws is not None and cdp.is_headless_running(self.port):
                self._ws.close()
                self._ws = None
            self._conn(True, headless)
        return self.info()

    def stop(self) -> bool:
        with self._lock:
            if self._ws:
                self._ws.close()
                self._ws = None
            return cdp.close_browser(self.port)

    # ---------- what the card and agents use ----------
    def shot(self, quality: int = 70) -> bytes | None:
        """A JPEG of the current page, or None when no browser is running."""
        res = self._call(lambda ws: ws.call("Page.captureScreenshot", {"format": "jpeg", "quality": quality}))
        return base64.b64decode(res["data"]) if res else None

    def info(self) -> dict:
        return self._call(lambda ws: cdp.eval_js(ws, "({title: document.title, url: location.href})")) or {}

    def act(self, action: str, **a) -> dict:
        if action not in ACTIONS:
            raise ValueError(f"unknown action '{action}' (one of {', '.join(ACTIONS)})")
        return self._call(lambda ws: getattr(self, "_" + action)(ws, **a), start=action == "goto") or {"ok": False}

    def _goto(self, ws, url: str = "", wait: str = "", **_):
        url = url.strip()
        if not url.startswith(("http://", "https://", "about:", "data:", "file:")):
            url = "https://" + url
        ws.call("Page.navigate", {"url": url})
        cdp.wait_ready(ws, wait, timeout=8.0)
        return {"ok": True, **cdp.eval_js(ws, "({title: document.title, url: location.href})")}

    def _click(self, ws, x: float | None = None, y: float | None = None, selector: str = "", **_):
        """Click at a fraction of the viewport (x, y in 0..1, as the canvas card sends) or on a CSS selector."""
        if selector:
            pt = cdp.eval_js(ws, f"(() => {{ const e = document.querySelector({json.dumps(selector)}); if (!e) return null;"
                                 " e.scrollIntoView({block: 'center'}); const r = e.getBoundingClientRect();"
                                 " return [r.left + r.width / 2, r.top + r.height / 2]; })()")
            if not pt:
                return {"ok": False, "error": f"nothing matches {selector}"}
            px, py = pt
        else:
            w, h = cdp.eval_js(ws, "[innerWidth, innerHeight]")
            px, py = float(x or 0) * w, float(y or 0) * h
        for kind in ("mousePressed", "mouseReleased"):
            ws.call("Input.dispatchMouseEvent", {"type": kind, "x": px, "y": py, "button": "left", "clickCount": 1})
        return {"ok": True, "x": round(px), "y": round(py)}

    def _type(self, ws, text: str = "", **_):
        ws.call("Input.insertText", {"text": text})
        return {"ok": True, "typed": len(text)}

    def _key(self, ws, key: str = "Enter", **_):
        code = KEYS.get(key, 0)
        for kind in ("keyDown", "keyUp"):
            ws.call("Input.dispatchKeyEvent", {"type": kind, "key": key, "windowsVirtualKeyCode": code,
                                               **({"text": "\r"} if key == "Enter" and kind == "keyDown" else {})})
        return {"ok": True, "key": key}

    def _scroll(self, ws, dy: float = 600, **_):
        cdp.eval_js(ws, f"scrollBy(0, {float(dy)})")
        return {"ok": True}

    def _back(self, ws, **_):
        cdp.eval_js(ws, "history.back()")
        cdp.wait_ready(ws, timeout=5.0)
        return {"ok": True}

    def _text(self, ws, limit: int = 6000, **_):
        """The page's readable text: what an agent reads instead of a screenshot (far fewer tokens)."""
        return {"ok": True, "text": cdp.eval_js(ws, f"document.body ? document.body.innerText.slice(0, {int(limit)}) : ''")}

    def _links(self, ws, filter: str = "", limit: int = 12, **_):
        js = (f"(() => {{ const f = {json.dumps(filter.lower())}, out = [], seen = new Set();"
              " for (const a of document.querySelectorAll('a[href]')) {"
              " const t = (a.innerText || a.title || a.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();"
              " if (!t || seen.has(a.href) || a.href.startsWith('javascript:')) continue;"
              " if (f && !t.toLowerCase().includes(f) && !a.href.toLowerCase().includes(f)) continue;"
              f" seen.add(a.href); out.push({{title: t.slice(0, 120), href: a.href}}); if (out.length >= {int(limit)}) break; }}"
              " return out; })()")
        return {"ok": True, "links": cdp.eval_js(ws, js)}
