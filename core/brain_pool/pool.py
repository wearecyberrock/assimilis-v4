"""Account pool: every OAuth login, API key and local model the owner (or team) plugged in.

Accounts live in data/brain_pool/accounts.json (no secrets). Secrets live in secrets.json (mode 0600) and are
never returned by `public()`. Every account carries an `owner` and a `visibility` ("private" | "shared").
"""
from __future__ import annotations

import json
import os
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from core import paths

STRATEGIES = ("round_robin", "least_used", "fill_first")
TIERS = ("local", "cheap", "frontier")
KINDS = ("oauth", "api_key", "local")


@dataclass
class Policy:
    """Per-request routing policy. All flags default to 'no opinion'."""

    tier: str | None = None  # force a tier chain
    local_only: bool = False  # never leave the machine
    prefer_owner: str | None = None  # try this owner's accounts first
    max_cost: float | None = None  # max estimated USD for this request
    requester: str | None = None  # who is asking (checked against private/shared)
    strategy: str | None = None  # override pool strategy
    need_tools: bool = False  # filled by the router from the request
    avoid_provider: str | None = None  # try other providers first (a reviewer avoids the worker's provider)
    task: str | None = None  # task type for learned routing (role/stage)
    stick: str | None = None  # provider that served this run's first call; tried first so a run keeps one model
    run: str | None = None  # run id the ledger files each call under (set by the gateway per Hermes run)
    saved_tokens: int = 0  # TPU: tokens the gateway trimmed from this call's prompt (for the ledger)
    nudge: str | None = None  # TPU: loop note the gateway added to this call, if any

    @classmethod
    def from_dict(cls, d: dict | None) -> "Policy":
        d = d or {}
        keys = cls.__dataclass_fields__.keys()
        return cls(**{k: v for k, v in d.items() if k in keys})


def _new_id(provider: str) -> str:
    return f"{provider}-{uuid.uuid4().hex[:6]}"


class AccountPool:
    def __init__(self, directory: Path | None = None, now=time.time):
        self.dir = Path(directory) if directory else paths.sub("brain_pool")
        self.dir.mkdir(parents=True, exist_ok=True)
        self._accounts_file = self.dir / "accounts.json"
        self._secrets_file = self.dir / "secrets.json"
        self._lock = threading.RLock()
        self._now = now
        self._rr: dict[str, int] = {}
        self._inflight: dict[str, int] = {}
        self._accounts: dict[str, dict] = {}
        self._secrets: dict[str, dict] = {}
        self._load()

    # ---------- persistence ----------
    def _load(self) -> None:
        for path, target in ((self._accounts_file, "_accounts"), (self._secrets_file, "_secrets")):
            try:
                setattr(self, target, json.loads(path.read_text("utf-8")))
            except (OSError, ValueError):
                setattr(self, target, {})

    def _save(self) -> None:
        self._accounts_file.write_text(json.dumps(self._accounts, indent=2), "utf-8")
        tmp = self._secrets_file.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(self._secrets, fh)
        os.replace(tmp, self._secrets_file)

    # ---------- CRUD ----------
    def add_account(self, *, provider: str, adapter: str, kind: str, tier: str, models: list[str],
                    owner: str | None = None, visibility: str = "private", base_url: str | None = None,
                    label: str | None = None, secret: dict | None = None, extra: dict | None = None,
                    cost_in: float = 0.0, cost_out: float = 0.0, account_id: str | None = None) -> dict:
        if kind not in KINDS:
            raise ValueError(f"kind must be one of {KINDS}")
        if tier not in TIERS:
            raise ValueError(f"tier must be one of {TIERS}")
        if visibility not in ("private", "shared"):
            raise ValueError("visibility must be 'private' or 'shared'")
        with self._lock:
            aid = account_id or _new_id(provider)
            self._accounts[aid] = {
                "id": aid, "provider": provider, "adapter": adapter, "kind": kind, "tier": tier,
                "models": list(models), "owner": owner or paths.default_owner(), "visibility": visibility,
                "base_url": base_url, "label": label or aid, "enabled": True, "extra": extra or {},
                "cost_in": cost_in, "cost_out": cost_out,  # USD per million tokens
                "cooldown_until": 0.0, "last_error": None,
                "usage": {"requests": 0, "tokens_in": 0, "tokens_out": 0, "cost": 0.0, "failures": 0},
            }
            if secret:
                self._secrets[aid] = secret
            self._save()
            return self.public(aid)

    def remove_account(self, aid: str) -> bool:
        with self._lock:
            gone = self._accounts.pop(aid, None) is not None
            self._secrets.pop(aid, None)
            self._save()
            return gone

    def update(self, aid: str, **fields: Any) -> dict:
        with self._lock:
            acc = self._accounts[aid]
            for k, v in fields.items():
                if k in ("enabled", "tier", "models", "visibility", "label", "base_url", "extra", "owner"):
                    acc[k] = v
            self._save()
            return self.public(aid)

    def get(self, aid: str) -> dict | None:
        return self._accounts.get(aid)

    def secret(self, aid: str) -> dict:
        return dict(self._secrets.get(aid, {}))

    def set_secret(self, aid: str, secret: dict) -> None:
        with self._lock:
            self._secrets[aid] = secret
            self._save()

    def public(self, aid: str) -> dict:
        acc = dict(self._accounts[aid])
        acc["has_secret"] = bool(self._secrets.get(aid))
        acc["cooling"] = max(0.0, acc["cooldown_until"] - self._now())
        return acc

    def list(self, *, requester: str | None = None) -> list[dict]:
        return [self.public(a) for a in self._accounts if self.allowed(self._accounts[a], requester)]

    # ---------- visibility / health ----------
    @staticmethod
    def allowed(acc: dict, requester: str | None) -> bool:
        """Private accounts are only usable by their owner. Shared ones by any team member."""
        if requester is None or acc["visibility"] == "shared":
            return True
        return acc["owner"] == requester

    def healthy(self, acc: dict) -> bool:
        return acc["enabled"] and acc["cooldown_until"] <= self._now()

    def cool_down(self, aid: str, seconds: float, reason: str | None = None) -> None:
        with self._lock:
            if aid in self._accounts:
                self._accounts[aid]["cooldown_until"] = self._now() + max(1.0, seconds)
                self._accounts[aid]["last_error"] = reason
                self._accounts[aid]["usage"]["failures"] += 1
                self._save()

    def clear_cooldown(self, aid: str) -> None:
        with self._lock:
            if aid in self._accounts:
                self._accounts[aid]["cooldown_until"] = 0.0
                self._accounts[aid]["last_error"] = None
                self._save()

    # ---------- selection ----------
    def candidates(self, provider: str, policy: Policy, strategy: str = "round_robin",
                   model: str | None = None, account_id: str | None = None,
                   kind: str | None = None) -> list[dict]:
        """Healthy, permitted accounts of one provider, ordered by strategy (and owner preference)."""
        with self._lock:
            pool = [a for a in self._accounts.values()
                    if a["provider"] == provider and self.healthy(a) and self.allowed(a, policy.requester)]
            if account_id:
                pool = [a for a in pool if a["id"] == account_id]
            if kind:
                pool = [a for a in pool if a["kind"] == kind]
            if not pool:
                return []
            if policy.local_only:
                pool = [a for a in pool if a["kind"] == "local"]
            if model and model != "auto":
                with_model = [a for a in pool if not a["models"] or model in a["models"]]
                pool = with_model or pool
            pool.sort(key=lambda a: a["id"])
            strategy = policy.strategy or strategy
            if strategy == "least_used":
                pool.sort(key=lambda a: (self._inflight.get(a["id"], 0), a["usage"]["requests"]))
            elif strategy == "round_robin" and pool:
                i = self._rr.get(provider, 0) % len(pool)
                pool = pool[i:] + pool[:i]
                self._rr[provider] = self._rr.get(provider, 0) + 1
            if policy.prefer_owner:
                pool.sort(key=lambda a: 0 if a["owner"] == policy.prefer_owner else 1)
            return [dict(a) for a in pool]

    def providers(self) -> list[str]:
        return sorted({a["provider"] for a in self._accounts.values()})

    def begin(self, aid: str) -> None:
        with self._lock:
            self._inflight[aid] = self._inflight.get(aid, 0) + 1

    def end(self, aid: str) -> None:
        with self._lock:
            self._inflight[aid] = max(0, self._inflight.get(aid, 0) - 1)

    def record_usage(self, aid: str, tokens_in: int, tokens_out: int) -> float:
        with self._lock:
            acc = self._accounts.get(aid)
            if not acc:
                return 0.0
            cost = (tokens_in * acc["cost_in"] + tokens_out * acc["cost_out"]) / 1_000_000
            u = acc["usage"]
            u["requests"] += 1
            u["tokens_in"] += tokens_in
            u["tokens_out"] += tokens_out
            u["cost"] += cost
            acc["last_error"] = None
            self._save()
            return cost
