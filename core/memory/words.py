"""Word matching shared by corrections (core/jobs/runner.py) and memory dreaming: content words with filler dropped
and plurals folded, so "Put the date on every report" matches "Always date the reports"."""
from __future__ import annotations

import re

FILLER = {"the", "and", "for", "with", "always", "every", "all", "any", "each", "you", "your", "that", "this",
          "must", "should", "please", "never", "don", "not"}


def words(s: str) -> set[str]:
    out = set()
    for w in re.findall(r"[a-z0-9]+", s.lower()):
        if len(w) > 2 and w not in FILLER:
            out.add(w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith("ss") else w)
    return out


def jaccard(a: str, b: str) -> float:
    wa, wb = words(a), words(b)
    return len(wa & wb) / len(wa | wb) if wa and wb else 0.0


def similar(a: str, b: str, threshold: float = 0.6) -> bool:
    return jaccard(a, b) >= threshold
