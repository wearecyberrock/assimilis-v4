"""The router: picks an account chain for a request and fails over until one answers.

Failover order: 429/quota -> cool that account down -> next healthy account of the same provider
-> next provider in the tier chain -> local model (if `fallback_local`).
"""
from __future__ import annotations

import time

import asyncio
import logging
from dataclasses import dataclass
from typing import Any, Callable

from core.brain_pool import config as bp_config
from core.brain_pool.adapters import load_adapters
from core.brain_pool.adapters.base import AdapterContext
from core.brain_pool.errors import (AdapterError, AllProvidersFailed, AuthError, BadRequest, RateLimited,
                                    UpstreamError)
from core.brain_pool.pool import AccountPool, Policy, TIERS

log = logging.getLogger("assimilis.brain_pool")


@dataclass
class Attempt:
    account: dict
    model: str


def parse_ref(model: str | None) -> dict:
    """'auto' | 'tier:cheap' | '@provider:model' | '@provider#account:model' | 'bare-model'."""
    model = (model or "auto").strip()
    if model.startswith("tier:") and model[5:] in TIERS:
        return {"tier": model[5:]}
    if model.startswith("@") and ":" in model:
        head, name = model[1:].split(":", 1)
        prov, _, acct = head.partition("#")
        return {"provider": prov, "account": acct or None, "model": name or None}
    if model.startswith("@"):
        prov, _, acct = model[1:].partition("#")
        return {"provider": prov, "account": acct or None}
    return {} if model == "auto" else {"model": model}


def estimate_tokens(request: dict) -> tuple[int, int]:
    chars = sum(len(str(m.get("content") or "")) for m in request.get("messages", []))
    chars += len(str(request.get("tools") or ""))
    return chars // 4 + 1, int(request.get("max_tokens") or request.get("max_completion_tokens") or 1000)


def classify_tier(request: dict, need_tools: bool) -> str:
    tokens_in, _ = estimate_tokens(request)
    return "frontier" if need_tools or tokens_in > 1500 else "cheap"


class Router:
    def __init__(self, pool: AccountPool, config: dict | None = None):
        self.pool = pool
        self.config = config or bp_config.load()
        self.adapters, self.skipped = load_adapters(self.config["adapters"])
        self.listeners: list[Callable[[dict], Any]] = []  # called with a result record after every attempt
        self.learning = None  # RouteStats, attached by the server state

    # ---------- planning ----------
    def plan(self, request: dict, policy: Policy | None = None) -> list[Attempt]:
        policy = policy or Policy()
        policy.need_tools = bool(request.get("tools"))
        ref = parse_ref(request.get("model"))
        tier = policy.tier or ref.get("tier") or classify_tier(request, policy.need_tools)
        chain = list(self.config["chains"].get(tier) or self.config["chains"]["frontier"])
        if policy.local_only:
            chain = ["local"]
        elif ref.get("provider"):
            chain = [ref["provider"]] + [p for p in chain if p != ref["provider"]]
        if self.config.get("fallback_local") and "local" not in chain:
            chain.append("local")
        tin, tout = estimate_tokens(request)
        seen, attempts = set(), []
        for entry in chain:
            for acc in self._accounts_for(entry, policy, ref):
                if acc["id"] in seen:
                    continue
                adapter = self.adapters.get(acc["adapter"])
                if adapter is None or (policy.need_tools and not adapter.supports_tools):
                    continue
                if policy.max_cost is not None and (tin * acc["cost_in"] + tout * acc["cost_out"]) / 1e6 > policy.max_cost:
                    continue
                seen.add(acc["id"])
                attempts.append(Attempt(acc, self._model_for(acc, ref)))
        if self.learning is not None:
            attempts = self.learning.order(policy.task, attempts)
        if policy.stick:  # a run keeps the provider it started on while that provider works
            attempts = [a for a in attempts if a.account["provider"] == policy.stick] + \
                       [a for a in attempts if a.account["provider"] != policy.stick]
        if policy.avoid_provider:  # stable: other providers first, the avoided one only as a last resort
            attempts = [a for a in attempts if a.account["provider"] != policy.avoid_provider] + \
                       [a for a in attempts if a.account["provider"] == policy.avoid_provider]
        return attempts

    def _accounts_for(self, entry: str, policy: Policy, ref: dict) -> list[dict]:
        strategy = self.config.get("strategy", "round_robin")
        if entry == "local":  # any local-kind account, whatever its provider name
            out: list[dict] = []
            for prov in self.pool.providers():
                out += self.pool.candidates(prov, policy, strategy, kind="local")
            return out
        account = ref.get("account") if ref.get("provider") == entry else None
        return self.pool.candidates(entry, policy, strategy, ref.get("model"), account)

    @staticmethod
    def _model_for(acc: dict, ref: dict) -> str:
        want = ref.get("model")
        if want and (not acc["models"] or want in acc["models"]):
            return want
        return acc["models"][0] if acc["models"] else (want or "auto")

    # ---------- execution ----------
    async def complete(self, request: dict, policy: Policy | None = None) -> tuple[dict, dict]:
        """Return (openai completion dict, meta). Raises AllProvidersFailed."""
        policy = policy or Policy()
        attempts = self.plan(request, policy)
        failures: list[dict] = []
        cd = self.config["cooldown_seconds"]
        for at in attempts:
            acc, adapter = at.account, self.adapters[at.account["adapter"]]
            ctx = AdapterContext(timeout=self.config.get("timeout_seconds", 120), now=self.pool._now,
                                 save_secret=lambda s, aid=acc["id"]: self.pool.set_secret(aid, s))
            self.pool.begin(acc["id"])
            t0 = time.monotonic()
            try:
                resp = await adapter.complete(acc, self.pool.secret(acc["id"]), {**request, "model": at.model}, ctx)
            except RateLimited as e:
                self.pool.cool_down(acc["id"], e.retry_after or cd["rate_limited"], f"rate_limited: {e}")
                failures.append(self._fail(acc, "rate_limited", e))
            except AuthError as e:
                self.pool.cool_down(acc["id"], cd["auth"], f"auth: {e}")
                failures.append(self._fail(acc, "auth", e))
            except UpstreamError as e:
                self.pool.cool_down(acc["id"], cd["upstream"], f"upstream: {e}")
                failures.append(self._fail(acc, "upstream", e))
            except BadRequest as e:
                failures.append(self._fail(acc, "bad_request", e))
            except AdapterError as e:
                failures.append(self._fail(acc, "error", e))
            except Exception as e:  # noqa: BLE001 - a broken adapter must not take the router down
                self.pool.cool_down(acc["id"], cd["upstream"], f"crash: {e}")
                failures.append(self._fail(acc, "crash", e))
            else:
                u = resp.get("usage", {})
                cost = self.pool.record_usage(acc["id"], u.get("prompt_tokens", 0), u.get("completion_tokens", 0))
                meta = {"account": acc["id"], "provider": acc["provider"], "owner": acc["owner"], "model": at.model,
                        "tier": acc["tier"], "cost": cost, "tokens_in": u.get("prompt_tokens", 0),
                        "tokens_out": u.get("completion_tokens", 0), "failovers": failures,
                        "ms": round((time.monotonic() - t0) * 1000), "task": policy.task,
                        "member": policy.requester, "run": policy.run,  # who asked, for the ledger
                        "saved_tokens": policy.saved_tokens, "nudged": bool(policy.nudge)}
                if self.learning is not None:
                    self.learning.record_call(policy.task, meta)
                self._emit({"ok": True, **meta})
                return resp, meta
            finally:
                self.pool.end(acc["id"])
            self._emit({"ok": False, **failures[-1]})
        raise AllProvidersFailed(failures)

    async def complete_many(self, requests: list[dict], policy: Policy | None = None,
                            concurrency: int = 4) -> list[tuple[dict, dict] | Exception]:
        """Dispatch requests in parallel; round-robin/least-used spreads them across accounts."""
        sem = asyncio.Semaphore(concurrency)

        async def one(r: dict):
            async with sem:
                try:
                    return await self.complete(r, Policy(**vars(policy)) if policy else None)
                except Exception as e:  # noqa: BLE001
                    return e

        return list(await asyncio.gather(*(one(r) for r in requests)))

    @staticmethod
    def _fail(acc: dict, kind: str, e: Exception) -> dict:
        return {"account": acc["id"], "provider": acc["provider"], "error": kind, "detail": str(e)[:300]}

    def _emit(self, record: dict) -> None:
        for fn in self.listeners:
            try:
                fn(record)
            except Exception:  # noqa: BLE001
                log.exception("router listener failed")

    def status(self) -> dict:
        return {"adapters": sorted(self.adapters), "skipped": self.skipped, "accounts": self.pool.list(),
                "chains": self.config["chains"], "strategy": self.config["strategy"]}
