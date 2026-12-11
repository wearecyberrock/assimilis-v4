"""Team members: data/team/members.yaml. Each member registers their own Brain Pool accounts (account `owner` = member
id) and chooses per account whether it is `private` (only their tasks) or `shared` (any member's tasks). The router
enforces that through Policy.requester; the ledger attributes every call to the member who asked."""
from __future__ import annotations

import re
import threading
import time
from pathlib import Path

import yaml

from core import paths

_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")


class Team:
    def __init__(self, path: Path | None = None):
        self.path = Path(path) if path else paths.sub("team") / "members.yaml"
        self._lock = threading.Lock()

    def _load(self) -> list[dict]:
        try:
            data = yaml.safe_load(self.path.read_text("utf-8")) or {}
        except FileNotFoundError:
            data = {}
        members = list(data.get("members") or [])
        owner = paths.default_owner()
        if not any(m.get("id") == owner for m in members):  # the machine's owner is always a member
            members.insert(0, {"id": owner, "name": owner.title(), "role": "owner", "joined": 0})
        return members

    def _save(self, members: list[dict]) -> None:
        self.path.write_text(yaml.safe_dump({"members": members}, sort_keys=False), "utf-8")

    def list(self) -> list[dict]:
        return self._load()

    def get(self, mid: str | None) -> dict | None:
        return next((m for m in self._load() if m["id"] == mid), None)

    def add(self, mid: str, name: str = "", role: str = "member") -> dict:
        mid = (mid or "").strip().lower()
        if not _ID.match(mid):
            raise ValueError("member id: lowercase letters, digits, - or _, up to 32")
        if role not in ("owner", "member"):
            raise ValueError("role must be owner or member")
        with self._lock:
            members = self._load()
            if any(m["id"] == mid for m in members):
                raise ValueError(f"{mid} is already a member")
            m = {"id": mid, "name": name or mid.title(), "role": role, "joined": int(time.time())}
            self._save(members + [m])
        return m

    def remove(self, mid: str) -> bool:
        if mid == paths.default_owner():
            raise ValueError("the owner cannot be removed")
        with self._lock:
            members = self._load()
            keep = [m for m in members if m["id"] != mid]
            self._save(keep)
        return len(keep) != len(members)
