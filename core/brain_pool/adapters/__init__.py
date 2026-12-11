"""Adapter registry with feature flags. A broken adapter module is skipped, never fatal."""
from __future__ import annotations

import importlib
import logging

from core.brain_pool.adapters.base import Adapter

log = logging.getLogger("assimilis.brain_pool")

MODULES = ("openai_compat", "oauth_codex", "oauth_claude", "oauth_antigravity")
_CLASSES = {"openai_compat": "OpenAICompat", "oauth_codex": "OAuthCodex", "oauth_claude": "OAuthClaude",
            "oauth_antigravity": "OAuthAntigravity"}


def load_adapters(flags: dict[str, bool] | None = None) -> tuple[dict[str, Adapter], dict[str, str]]:
    """Return (loaded adapters, {name: reason}) for adapters that are disabled or failed to import."""
    flags, loaded, skipped = flags or {}, {}, {}
    for name in MODULES:
        if not flags.get(name, True):
            skipped[name] = "disabled by feature flag"
            continue
        try:
            mod = importlib.import_module(f"core.brain_pool.adapters.{name}")
            loaded[name] = getattr(mod, _CLASSES[name])()
        except Exception as e:  # noqa: BLE001 - isolation is the point
            skipped[name] = f"{type(e).__name__}: {e}"
            log.warning("adapter %s skipped: %s", name, skipped[name])
    return loaded, skipped
