"""Routing that learns. Per task type (a role/stage name) and per provider:model, keep calls, check verdicts, cost and
latency, and order the router's candidates by a score: pass rate first, then cost and speed. Unknown routes get a neutral
prior so new accounts are still tried. Stored as one JSON file under data/brain_pool/."""
from __future__ import annotations

import json
import threading
from pathlib import Path


class RouteStats:
    def __init__(self, path: Path):
        self.path = Path(path)
        self._lock = threading.Lock()
        try:
            self.data: dict[str, dict] = json.loads(self.path.read_text("utf-8"))
        except (OSError, ValueError):
            self.data = {}

    @staticmethod
    def key(task: str, provider: str, model: str) -> str:
        return f"{task}|{provider}:{model}"

    def _row(self, task: str, provider: str, model: str) -> dict:
        return self.data.setdefault(self.key(task, provider, model), {"calls": 0, "passes": 0, "fails": 0, "cost": 0.0, "ms": 0.0})

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, indent=1), "utf-8")
        tmp.replace(self.path)

    def record_call(self, task: str, meta: dict) -> None:
        if not task or not meta.get("provider"):
            return
        with self._lock:
            r = self._row(task, meta["provider"], meta.get("model", ""))
            r["calls"] += 1
            r["cost"] += float(meta.get("cost") or 0)
            r["ms"] += float(meta.get("ms") or 0)
            self._save()

    def record_verdict(self, task: str, provider: str, model: str, passed: bool) -> None:
        if not task or not provider:
            return
        with self._lock:
            r = self._row(task, provider, model)
            r["passes" if passed else "fails"] += 1
            self._save()

    def score(self, task: str, provider: str, model: str) -> float:
        r = self.data.get(self.key(task, provider, model))
        if not r or not (r["passes"] or r["fails"]):
            return 0.5  # neutral prior until a check has judged the route: untried routes stay in play
        rate = (r["passes"] + 1) / (r["passes"] + r["fails"] + 2)  # Laplace-smoothed pass rate
        n = max(1, r["calls"])
        cost, secs = r["cost"] / n, r["ms"] / n / 1000
        return rate - min(0.2, cost * 2) - min(0.1, secs / 600)

    def order(self, task: str | None, attempts: list) -> list:
        if not task:
            return attempts
        ranked = sorted(enumerate(attempts), key=lambda ia: (-self.score(task, ia[1].account["provider"], ia[1].model), ia[0]))
        return [a for _, a in ranked]

    def table(self, task: str | None = None) -> list[dict]:
        out = []
        for k, r in self.data.items():
            t, route = k.split("|", 1)
            if task and t != task:
                continue
            prov, _, model = route.partition(":")
            out.append({"task": t, "provider": prov, "model": model, **r, "score": round(self.score(t, prov, model), 3)})
        return sorted(out, key=lambda r: (r["task"], -r["score"]))
