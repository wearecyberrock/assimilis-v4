"""Cost ledger: every model call, per run / account / member / day. Append-only JSONL, summed on read.

`owner` is who owns the account that served the call; `member` is who asked (their task), so a shared account's
spend is billed to the member who used it."""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path

from core import paths


class Ledger:
    def __init__(self, path: Path | None = None, now=time.time):
        self.path = Path(path) if path else paths.sub("ledger") / "calls.jsonl"
        self._lock, self._now = threading.Lock(), now

    def record(self, rec: dict, run_id: str | None = None) -> None:
        row = {"ts": self._now(), "run": run_id or rec.get("run"), "account": rec.get("account"), "provider": rec.get("provider"),
               "owner": rec.get("owner"), "member": rec.get("member") or rec.get("owner"), "task": rec.get("task"),
               "model": rec.get("model"), "tier": rec.get("tier"),
               "tokens_in": rec.get("tokens_in", 0), "tokens_out": rec.get("tokens_out", 0), "cost": rec.get("cost", 0.0),
               "saved": rec.get("saved_tokens", 0), "nudged": bool(rec.get("nudged"))}
        with self._lock, self.path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(row) + "\n")

    def rows(self, since: float = 0.0) -> list[dict]:
        if not self.path.exists():
            return []
        out = []
        for line in self.path.read_text("utf-8").splitlines():
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if r["ts"] >= since:
                out.append(r)
        return out

    def summary(self, since: float = 0.0, by: str | None = None) -> dict:
        rows = self.rows(since)
        total = {"calls": len(rows), "tokens": sum(r["tokens_in"] + r["tokens_out"] for r in rows),
                 "cost": round(sum(r["cost"] for r in rows), 6)}
        if by:
            groups: dict[str, dict] = {}
            for r in rows:
                g = groups.setdefault(str(r.get(by)), {"calls": 0, "tokens": 0, "cost": 0.0})
                g["calls"] += 1; g["tokens"] += r["tokens_in"] + r["tokens_out"]; g["cost"] = round(g["cost"] + r["cost"], 6)
            total["by"] = groups
        return total

    def today(self) -> dict:
        t = time.localtime(self._now())
        midnight = time.mktime((t.tm_year, t.tm_mon, t.tm_mday, 0, 0, 0, 0, 0, -1))
        return self.summary(midnight)
