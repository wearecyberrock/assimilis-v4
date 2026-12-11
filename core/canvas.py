"""The World canvas store: objects on an infinite pan/zoom canvas. Every object carries an `owner`.

Kinds: grid (Variation Grid) | custom (AI-built object) | external (harness object) | browser (live browser card)
       | role (role-folder inspector) | hologram | note
Wires are not plumbing: there are none. Objects may carry `provenance` (ids of what produced them), drawn faintly.
"""
from __future__ import annotations

import json
import threading
import time
import uuid
from pathlib import Path

from core import paths

KINDS = ("grid", "custom", "external", "browser", "role", "hologram", "note", "runtree", "ledger")
DEFAULT_SIZE = {"grid": (720, 520), "browser": (640, 440), "role": (420, 380), "custom": (480, 360),
                "external": (420, 300), "hologram": (460, 400), "note": (300, 200), "runtree": (520, 440), "ledger": (460, 320)}


class Canvas:
    def __init__(self, path: Path | None = None, name: str = "default"):
        self.path = Path(path) if path else paths.sub("canvas") / f"{name}.json"
        self._name = name
        self._lock = threading.RLock()
        self._mtime = -1
        self.doc = {"name": name, "objects": {}, "view": {"x": 0, "y": 0, "zoom": 1}}
        self._sync()

    def _sync(self) -> None:
        try:
            st = self.path.stat().st_mtime_ns
        except OSError:
            return
        if st != self._mtime:
            try:
                self.doc = json.loads(self.path.read_text("utf-8"))
                self._mtime = st
            except (OSError, ValueError):
                pass

    def _save(self) -> None:
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.doc), "utf-8")
        tmp.replace(self.path)
        try:
            self._mtime = self.path.stat().st_mtime_ns
        except OSError:
            pass

    def add(self, kind: str, *, owner: str | None = None, title: str | None = None, x: float = 0, y: float = 0,
            props: dict | None = None, provenance: list[str] | None = None, obj_id: str | None = None) -> dict:
        if kind not in KINDS:
            raise ValueError(f"unknown kind '{kind}' (one of {KINDS})")
        w, h = DEFAULT_SIZE[kind]
        with self._lock:
            self._sync()
            oid = obj_id or f"obj-{uuid.uuid4().hex[:8]}"
            obj = {"id": oid, "kind": kind, "owner": owner or paths.default_owner(), "title": title or kind.title(),
                   "x": x, "y": y, "w": w, "h": h, "props": props or {}, "provenance": provenance or [],
                   "feedback": [], "created": int(time.time()), "updated": int(time.time())}
            self.doc["objects"][oid] = obj
            self._save()
            return obj

    def get(self, oid: str) -> dict | None:
        with self._lock:
            self._sync()
            return self.doc["objects"].get(oid)

    def update(self, oid: str, **fields) -> dict:
        with self._lock:
            self._sync()
            obj = self.doc["objects"][oid]
            for k in ("title", "x", "y", "w", "h", "provenance"):
                if k in fields:
                    obj[k] = fields[k]
            if "props" in fields:  # shallow merge: callers send only what changed
                obj["props"].update(fields["props"])
            obj["updated"] = int(time.time())
            self._save()
            return obj

    def remove(self, oid: str) -> bool:
        with self._lock:
            self._sync()
            gone = self.doc["objects"].pop(oid, None) is not None
            self._save()
            return gone

    def objects(self, owner: str | None = None) -> list[dict]:
        with self._lock:
            self._sync()
            return [o for o in self.doc["objects"].values() if owner is None or o["owner"] == owner]

    def set_view(self, x: float, y: float, zoom: float) -> None:
        with self._lock:
            self._sync()
            self.doc["view"] = {"x": x, "y": y, "zoom": max(0.1, min(4.0, zoom))}
            self._save()

    def add_feedback(self, oid: str, entry: dict) -> None:
        with self._lock:
            self.doc["objects"][oid]["feedback"].append({"ts": int(time.time()), **entry})
            self.doc["objects"][oid]["feedback"] = self.doc["objects"][oid]["feedback"][-50:]
            self._save()
