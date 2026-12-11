"""Failure types adapters raise so the router can decide: cool down, skip, or give up."""
from __future__ import annotations


class AdapterError(Exception):
    """Base class. `status` is the upstream HTTP status when there is one."""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class RateLimited(AdapterError):
    """429 / quota exhausted. The account is cooled down for `retry_after` seconds."""

    def __init__(self, message: str = "rate limited", retry_after: float | None = None, status: int | None = 429):
        super().__init__(message, status)
        self.retry_after = retry_after


class AuthError(AdapterError):
    """Token missing, expired and not refreshable, or rejected. Needs the owner to re-link."""


class UpstreamError(AdapterError):
    """5xx, network failure, timeout, or a crashed CLI. Transient: short cooldown."""


class BadRequest(AdapterError):
    """The provider rejected the request itself. No cooldown; another provider may accept it."""


class AllProvidersFailed(Exception):
    """Every candidate in the chain failed. `attempts` lists what was tried and why it failed."""

    def __init__(self, attempts: list[dict]):
        super().__init__("all providers failed: " + "; ".join(
            f"{a['account']}:{a['error']}" for a in attempts) if attempts else "no usable account in chain")
        self.attempts = attempts
