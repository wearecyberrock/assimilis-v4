"""Promises: things the owner said they'd do. Orbit nodes on the Core; pulse when due."""
from __future__ import annotations

import json
import threading
import time
import uuid
from pathlib import Path

from core import paths


class Promises:
    def __init__(self, path: Path | None = None):
        self.path = Path(path) if path else paths.sub("vault") / "promises.json"
        self._lock = threading.Lock()

    def _read(self) -> list[dict]:
        try:
            return json.loads(self.path.read_text("utf-8"))
        except (OSError, ValueError):
            return []

    def list(self, owner: str | None = None) -> list[dict]:
        return [p for p in self._read() if owner is None or p["owner"] == owner]

    def add(self, text: str, due: float | None = None, owner: str | None = None) -> dict:
        p = {"id": f"prm-{uuid.uuid4().hex[:8]}", "text": " ".join(text.split()), "due": due, "done": False,
             "owner": owner or paths.default_owner(), "created": int(time.time())}
        with self._lock:
            items = self._read() + [p]
            self.path.write_text(json.dumps(items), "utf-8")
        return p

    def complete(self, pid: str) -> bool:
        with self._lock:
            items, hit = self._read(), False
            for p in items:
                if p["id"] == pid:
                    p["done"], hit = True, True
            self.path.write_text(json.dumps(items), "utf-8")
            return hit
