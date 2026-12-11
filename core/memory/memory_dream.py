"""Memory dreaming: a tidy-up pass over the vault, run on a timer by the server (and on demand).

1. Duplicates: facts saying the same thing (same owner) merge into the newest wording; tags are combined.
2. Stale: facts about "now" (today, currently, this week...) older than `stale_days` are archived.
3. Contradictions: two facts about the same subject where one denies the other, or gives a different value
   ("X is A" / "X is B"), keep the newer one; the older is archived with the reason.
4. Rules: near-duplicate rules in the same scope merge into one (owners combined).
5. Distil: a correction noted twice or more in IMPROVEMENTS.md becomes a rule (source "dream").

Nothing is deleted outright: everything removed goes to vault/dream/archive.md with why. A report of each pass is
appended to vault/dream/DREAMS.md and returned. Ideas taken from openmausbot's memory-dream, memory-tidy,
memory-fact-checks and skill-learn (no code copied); matching uses core/memory/words.py, shared with job corrections."""
from __future__ import annotations

import json
import re
import time

from core.memory.vault import Vault
from core.memory.words import jaccard as _jaccard, words as _words

NOW_WORDS = re.compile(r"\b(today|tonight|tomorrow|yesterday|currently|right now|this (week|month|morning|evening)|at the moment)\b", re.I)
NEGATION = re.compile(r"\b(not|no longer|never|isn't|aren't|doesn't|don't|won't|stopped)\b", re.I)
VALUE = re.compile(r"^(?P<subject>.+?)\s+(?:is|are|=|uses|prefers|lives in|works at)\s+(?P<value>.+)$", re.I)


def _subject(text: str) -> tuple[str, str] | None:
    m = VALUE.match(NEGATION.sub("", text).strip().rstrip("."))
    return (" ".join(sorted(_words(m["subject"]))), m["value"].strip().lower()) if m else None


class Dreamer:
    def __init__(self, vault: Vault, *, dup: float = 0.8, rule_dup: float = 0.7, stale_days: int = 30, now=time.time):
        self.vault, self.dup, self.rule_dup, self.stale_days, self._now = vault, dup, rule_dup, stale_days, now
        self.dir = vault.dir / "dream"

    def dream(self) -> dict:
        self.dir.mkdir(exist_ok=True)
        archived: list[tuple[dict, str]] = []
        facts = sorted(self.vault.facts(), key=lambda f: f["ts"])
        facts, merged = self._dedupe(facts, archived)
        facts, stale = self._stale(facts, archived)
        facts, conflicts = self._contradictions(facts, archived)
        rules, rule_merges = self._merge_rules(self.vault.rules())
        rules, distilled = self._distil(rules)
        if archived or merged:
            self.vault.replace_facts(facts)
        if rule_merges or distilled:
            self.vault.replace_rules(rules)
        report = {"ts": int(self._now()), "facts": len(facts), "merged_facts": merged, "stale": stale,
                  "contradictions": conflicts, "merged_rules": rule_merges, "new_rules": distilled}
        self._write(report, archived)
        return report

    # ---- facts ----
    def _dedupe(self, facts: list[dict], archived: list) -> tuple[list[dict], int]:
        kept: list[dict] = []
        for f in facts:  # oldest first, so a later duplicate replaces the wording but keeps one entry
            neg = bool(NEGATION.search(f["text"]))  # "X" and "not X" share their words but are a contradiction
            twin = next((k for k in kept if k["owner"] == f["owner"] and bool(NEGATION.search(k["text"])) == neg
                         and _jaccard(k["text"], f["text"]) >= self.dup), None)
            if twin is None:
                kept.append(dict(f))
                continue
            archived.append((dict(twin), f"duplicate of {f['id']}"))
            twin.update(text=f["text"], ts=f["ts"], tags=sorted(set(twin["tags"]) | set(f["tags"])))
        return kept, len(facts) - len(kept)

    def _stale(self, facts: list[dict], archived: list) -> tuple[list[dict], int]:
        cutoff, kept = self._now() - self.stale_days * 86400, []
        for f in facts:
            if f["ts"] < cutoff and NOW_WORDS.search(f["text"]) and "keep" not in f["tags"]:
                archived.append((f, f"stale: about 'now' and older than {self.stale_days} days"))
            else:
                kept.append(f)
        return kept, len(facts) - len(kept)

    def _contradictions(self, facts: list[dict], archived: list) -> tuple[list[dict], int]:
        drop: dict[str, str] = {}
        for i, old in enumerate(facts):
            for new in facts[i + 1:]:  # facts are oldest first: `new` is newer
                if old["owner"] != new["owner"] or old["id"] in drop:
                    continue
                negates = bool(NEGATION.search(old["text"])) != bool(NEGATION.search(new["text"]))
                if negates and _jaccard(old["text"], new["text"]) >= 0.6:
                    drop[old["id"]] = f"contradicted by newer {new['id']}: {new['text']}"
                    continue
                a, b = _subject(old["text"]), _subject(new["text"])
                if a and b and a[0] and a[0] == b[0] and a[1] != b[1]:
                    drop[old["id"]] = f"replaced by newer value in {new['id']}: {new['text']}"
        for f in facts:
            if f["id"] in drop:
                archived.append((f, drop[f["id"]]))
        return [f for f in facts if f["id"] not in drop], len(drop)

    # ---- rules ----
    def _merge_rules(self, rules: list[dict]) -> tuple[list[dict], int]:
        kept: list[dict] = []
        for r in rules:
            twin = next((k for k in kept if k["scope"] == r["scope"] and _jaccard(k["rule"], r["rule"]) >= self.rule_dup), None)
            if twin is None:
                kept.append(dict(r))
                continue
            owners = sorted(set(str(twin["owner"]).split(", ")) | {r["owner"]})
            twin.update(owner=", ".join(owners), rule=max(twin["rule"], r["rule"], key=len))  # keep the fuller wording
        return kept, len(rules) - len(kept)

    def _distil(self, rules: list[dict]) -> tuple[list[dict], int]:
        notes = [re.sub(r"^\d{4}-\d\d-\d\d \([^)]*\):\s*", "", n) for n in self.vault.improvements()]
        new = 0
        for i, n in enumerate(notes):
            again = sum(1 for m in notes[i + 1:] if _jaccard(n, m) >= 0.6)
            seen_before = any(_jaccard(n, m) >= 0.6 for m in notes[:i])
            if again and not seen_before and not any(_jaccard(n, r["rule"]) >= self.rule_dup for r in rules):
                rules.append({"id": f"rule-dream{int(self._now())}{i}", "ts": int(self._now()), "owner": "dream",
                              "scope": "global", "rule": n, "source": f"noted {again + 1} times in IMPROVEMENTS.md"})
                new += 1
        return rules, new

    def _write(self, report: dict, archived: list) -> None:
        if archived:
            with (self.dir / "archive.md").open("a", encoding="utf-8") as fh:
                for f, why in archived:
                    fh.write(f"- {time.strftime('%Y-%m-%d', time.localtime(self._now()))} {f['id']} ({f['owner']}): {f['text']}  _— {why}_\n")
        with (self.dir / "DREAMS.md").open("a", encoding="utf-8") as fh:
            fh.write(f"- {time.strftime('%Y-%m-%d %H:%M', time.localtime(report['ts']))}: " + json.dumps(
                {k: v for k, v in report.items() if k != "ts"}) + "\n")
        (self.dir / "last.json").write_text(json.dumps(report), "utf-8")
