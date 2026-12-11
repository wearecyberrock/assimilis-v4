"""Paired devices: HES phones and other Assimilis installs. The pairing code is the same JSON HES Mobile already takes:

    {"server_url": ..., "fallback_url": ..., "device_id": ..., "token": "hes_...", "hmac_secret": ...}

Adapted from the donor's organelle/hes/store.py (pair_device, authenticate_device_token, revoke_device): tokens are
random, stored only as a SHA-256 hash, and die with revoke. At most 25 devices. Every device carries an `owner`.
"""
from __future__ import annotations

import hashlib
import json
import re
import secrets
import threading
import time
import uuid

from core import paths

PLATFORMS = ("android", "ios", "desktop", "windows", "macos", "linux", "web", "assimilis")
MAX_DEVICES = 25


def _hash(token: str) -> str:
    return hashlib.sha256(str(token or "").encode("utf-8")).hexdigest()


class Devices:
    def __init__(self, path=None):
        self.path = path or paths.sub("hes") / "devices.json"
        self._lock = threading.Lock()

    def _load(self) -> list[dict]:
        try:
            return json.loads(self.path.read_text("utf-8"))
        except (OSError, ValueError):
            return []

    def _save(self, rows: list[dict]) -> None:
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(rows, indent=1), "utf-8")
        tmp.replace(self.path)

    @staticmethod
    def public(d: dict) -> dict:
        return {k: d[k] for k in ("id", "name", "platform", "owner", "created_at", "last_seen")}

    def pair(self, name: str, *, platform: str = "android", owner: str | None = None, server_url: str = "",
             fallback_url: str = "") -> dict:
        """A new device and its one-time pairing code (the token is shown once and never stored in the clear)."""
        clean = re.sub(r"\s+", " ", str(name or "")).strip()[:60]
        if not clean:
            raise ValueError("Device name is required")
        plat = str(platform or "android").strip().lower()[:24]
        if plat not in PLATFORMS:
            raise ValueError(f"platform must be one of {', '.join(PLATFORMS)}")
        token, hmac_secret, now = "hes_" + secrets.token_urlsafe(32), secrets.token_hex(32), time.time()
        dev = {"id": "dev-" + uuid.uuid4().hex[:12], "name": clean, "platform": plat, "owner": owner or paths.default_owner(),
               "created_at": now, "last_seen": now, "token_hash": _hash(token), "hmac_secret": hmac_secret}
        with self._lock:
            rows = self._load()
            if len(rows) >= MAX_DEVICES:
                raise ValueError("Too many paired devices: revoke one first")
            rows.append(dev)
            self._save(rows)
        code = {"server_url": server_url, "fallback_url": fallback_url, "device_id": dev["id"], "token": token,
                "hmac_secret": hmac_secret}
        return {"device": self.public(dev), "code": code}

    def list(self, owner: str | None = None) -> list[dict]:
        return [self.public(d) for d in self._load() if owner is None or d["owner"] == owner]

    def revoke(self, device_id: str) -> bool:
        with self._lock:
            rows = self._load()
            kept = [d for d in rows if d["id"] != device_id]
            self._save(kept)
        return len(kept) != len(rows)

    def authenticate(self, token: str) -> dict | None:
        """The device for a `hes_...` bearer token, or None. Updates last_seen."""
        if not isinstance(token, str) or not token.startswith("hes_") or len(token) < 20:
            return None
        th = _hash(token)
        with self._lock:
            rows = self._load()
            for d in rows:
                if secrets.compare_digest(d["token_hash"], th):
                    d["last_seen"] = time.time()
                    self._save(rows)
                    return self.public(d)
        return None
