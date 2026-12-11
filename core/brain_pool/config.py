"""data/brain_pool.yaml: the failover chains, strategy and feature flags. Written with defaults on first run."""
from __future__ import annotations

from pathlib import Path

import yaml

from core import paths

DEFAULT = {
    "strategy": "round_robin",  # round_robin | least_used | fill_first
    "cooldown_seconds": {"rate_limited": 60, "upstream": 20, "auth": 600},
    "fallback_local": True,  # last resort: any healthy local model
    "chains": {  # provider order per tier; same-provider accounts are exhausted before the next provider
        "frontier": ["claude", "codex", "antigravity", "openrouter", "openai", "local"],
        "cheap": ["openrouter", "groq", "gemini", "antigravity", "local"],
        "local": ["local"],
    },
    "adapters": {"openai_compat": True, "oauth_codex": True, "oauth_claude": True, "oauth_antigravity": True},
    "timeout_seconds": 120,
}


def load(path: Path | None = None) -> dict:
    path = Path(path) if path else paths.data_dir() / "brain_pool.yaml"
    if not path.exists():
        path.write_text(yaml.safe_dump(DEFAULT, sort_keys=False), "utf-8")
        return _copy(DEFAULT)
    user = yaml.safe_load(path.read_text("utf-8")) or {}
    merged = _copy(DEFAULT)
    for k, v in user.items():
        if isinstance(v, dict) and isinstance(merged.get(k), dict):
            merged[k].update(v)
        else:
            merged[k] = v
    return merged


def _copy(d: dict) -> dict:
    return yaml.safe_load(yaml.safe_dump(d))
