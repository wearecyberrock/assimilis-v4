"""The live run tree. One job is one tree: job -> stage -> worker / reviewer / subagent. Every node shows its account,
provider, model, tokens, cost, tool calls, output and verification verdict. The tree is saved as tree.json in the job
folder (status lives on disk) and bumps a version number so the UI can follow it live."""
from __future__ import annotations

import json
import threading
import time
import uuid
from pathlib import Path

MAX_TOOL_LOG = 200


class RunTree:
    def __init__(self, path: Path):
        self.path = Path(path)
        self._lock = threading.RLock()
        self.version = 0
        try:
            d = json.loads(self.path.read_text("utf-8"))
            self.nodes: dict[str, dict] = d["nodes"]
            self.root: str | None = d.get("root")
        except (OSError, ValueError, KeyError):
            self.nodes, self.root = {}, None

    def add(self, kind: str, label: str, parent: str | None = None, **fields) -> str:
        nid = f"{kind}-{uuid.uuid4().hex[:6]}"
        node = {"id": nid, "kind": kind, "label": label, "parent": parent, "status": "running", "started": time.time(),
                "ended": None, "account": None, "provider": None, "model": None, "tokens_in": 0, "tokens_out": 0,
                "cost": 0.0, "tools": [], "output": "", "verify": None, **fields}
        with self._lock:
            self.nodes[nid] = node
            if parent is None and self.root is None:
                self.root = nid
            self._changed()
        return nid

    def update(self, nid: str, **fields) -> None:
        with self._lock:
            n = self.nodes[nid]
            n.update(fields)
            if fields.get("status") in ("done", "failed", "stopped", "blocked") and not n.get("ended"):
                n["ended"] = time.time()
            self._changed()

    def tool(self, nid: str, call_id: str, name: str, args) -> None:
        with self._lock:
            log = self.nodes[nid]["tools"]
            if len(log) < MAX_TOOL_LOG:
                log.append({"id": call_id, "name": name, "args": _short(args), "result": None, "t": time.time()})
            self._changed()

    def tool_done(self, nid: str, call_id: str, result) -> None:
        with self._lock:
            for t in reversed(self.nodes[nid]["tools"]):
                if t["id"] == call_id:
                    t["result"] = _short(result)
                    break
            self._changed()

    def absorb_routes(self, nid: str, routes: list[dict]) -> None:
        """Fill account/model/tokens/cost from the Brain Pool's per-call records for this node's run."""
        if not routes:
            return
        last = routes[-1]
        self.update(nid, account=last.get("account"), provider=last.get("provider"), model=last.get("model"),
                    tokens_in=sum(r.get("tokens_in", 0) for r in routes), tokens_out=sum(r.get("tokens_out", 0) for r in routes),
                    cost=round(sum(r.get("cost", 0.0) for r in routes), 6), calls=len(routes))

    def totals(self) -> dict:
        with self._lock:
            ns = list(self.nodes.values())
        return {"nodes": len(ns), "cost": round(sum(n["cost"] for n in ns), 6),
                "tokens": sum(n["tokens_in"] + n["tokens_out"] for n in ns), "tool_calls": sum(len(n["tools"]) for n in ns)}

    def to_dict(self) -> dict:
        with self._lock:
            return {"root": self.root, "version": self.version, "nodes": json.loads(json.dumps(self.nodes)), "totals": self.totals()}

    def _changed(self) -> None:
        self.version += 1
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"root": self.root, "nodes": self.nodes}, indent=1), "utf-8")
        tmp.replace(self.path)


def _short(v, n: int = 400) -> str:
    s = v if isinstance(v, str) else json.dumps(v, default=str)
    return s if len(s) <= n else s[:n] + "…"
