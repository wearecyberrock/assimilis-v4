"""The Assimilis vault: one memory in ./data/vault. Plain files, readable and editable by the owner.

MEMORY.md        facts, one per line          OPINION.md       taste + corrections, human-readable
rules.jsonl      machine rules (with owner)   IMPROVEMENTS.md  things to do better next time
"""
from __future__ import annotations

import json
import math
import re
import threading
import time
import uuid
from pathlib import Path

from core import paths

_WORD = re.compile(r"[a-z0-9_]{2,}")


def _tokens(text: str) -> list[str]:
    return _WORD.findall(text.lower())


class Vault:
    def __init__(self, directory: Path | None = None):
        self.dir = Path(directory) if directory else paths.sub("vault")
        self.dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        for name in ("MEMORY.md", "OPINION.md", "IMPROVEMENTS.md", "rules.jsonl"):
            (self.dir / name).touch(exist_ok=True)

    # ---------- facts ----------
    def remember(self, text: str, owner: str | None = None, tags: list[str] | None = None) -> dict:
        entry = {"id": f"mem-{uuid.uuid4().hex[:8]}", "ts": int(time.time()), "owner": owner or paths.default_owner(),
                 "tags": tags or [], "text": " ".join(text.split())}
        with self._lock, (self.dir / "MEMORY.md").open("a", encoding="utf-8") as f:
            f.write(f"- {entry['id']} | {entry['ts']} | {entry['owner']} | {','.join(entry['tags'])} | {entry['text']}\n")
        return entry

    def facts(self) -> list[dict]:
        out = []
        for line in (self.dir / "MEMORY.md").read_text("utf-8").splitlines():
            parts = line[2:].split(" | ", 4) if line.startswith("- ") else []
            if len(parts) == 5:
                out.append({"id": parts[0], "ts": int(parts[1] or 0), "owner": parts[2],
                            "tags": [t for t in parts[3].split(",") if t], "text": parts[4]})
        return out

    def replace_facts(self, facts: list[dict]) -> None:
        """Rewrite MEMORY.md (used by memory dreaming to tidy/merge)."""
        with self._lock:
            lines = [f"- {f['id']} | {f['ts']} | {f['owner']} | {','.join(f['tags'])} | {f['text']}" for f in facts]
            (self.dir / "MEMORY.md").write_text("\n".join(lines) + ("\n" if lines else ""), "utf-8")

    # ---------- rules ----------
    def add_rule(self, rule: str, owner: str | None = None, scope: str = "global", source: str | None = None) -> dict:
        r = {"id": f"rule-{uuid.uuid4().hex[:8]}", "ts": int(time.time()), "owner": owner or paths.default_owner(),
             "scope": scope, "rule": " ".join(rule.split()), "source": source}
        with self._lock:
            with (self.dir / "rules.jsonl").open("a", encoding="utf-8") as f:
                f.write(json.dumps(r) + "\n")
            with (self.dir / "OPINION.md").open("a", encoding="utf-8") as f:
                f.write(f"- [{r['scope']}] {r['rule']}  _(by {r['owner']})_\n")
        return r

    def rules(self, scope: str | None = None) -> list[dict]:
        out = []
        for line in (self.dir / "rules.jsonl").read_text("utf-8").splitlines():
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if scope is None or r["scope"] in ("global", scope):
                out.append(r)
        return out

    def replace_rules(self, rules: list[dict]) -> None:
        """Rewrite rules.jsonl and the rule lines of OPINION.md (memory dreaming). Other OPINION.md lines are kept."""
        with self._lock:
            (self.dir / "rules.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rules), "utf-8")
            keep = [ln for ln in (self.dir / "OPINION.md").read_text("utf-8").splitlines() if not re.match(r"^- \[[^\]]+\] ", ln)]
            lines = keep + [f"- [{r['scope']}] {r['rule']}  _(by {r['owner']})_" for r in rules]
            (self.dir / "OPINION.md").write_text("\n".join(lines) + ("\n" if lines else ""), "utf-8")

    def improvements(self) -> list[str]:
        return [ln[2:] for ln in (self.dir / "IMPROVEMENTS.md").read_text("utf-8").splitlines() if ln.startswith("- ")]

    def improve(self, note: str, owner: str | None = None) -> None:
        with self._lock, (self.dir / "IMPROVEMENTS.md").open("a", encoding="utf-8") as f:
            f.write(f"- {time.strftime('%Y-%m-%d')} ({owner or paths.default_owner()}): {' '.join(note.split())}\n")

    # ---------- selective recall (MPU) ----------
    def recall(self, query: str, k: int = 5, requester: str | None = None) -> list[dict]:
        """Top-K facts for a query (BM25-lite). Only what is relevant ever reaches the prompt."""
        facts = [f for f in self.facts() if requester is None or f["owner"] == requester or "shared" in f["tags"]]
        q = set(_tokens(query))
        if not q or not facts:
            return []
        docs = [_tokens(f["text"] + " " + " ".join(f["tags"])) for f in facts]
        avg = sum(map(len, docs)) / len(docs) or 1
        df = {t: sum(t in d for d in docs) for t in q}
        scored = []
        for f, d in zip(facts, docs):
            s = 0.0
            for t in q:
                tf = d.count(t)
                if tf:
                    idf = math.log(1 + (len(docs) - df[t] + 0.5) / (df[t] + 0.5))
                    s += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * len(d) / avg))
            if s > 0:
                scored.append((s, f))
        scored.sort(key=lambda x: (-x[0], -x[1]["ts"]))
        return [dict(f, score=round(s, 3)) for s, f in scored[:k]]
