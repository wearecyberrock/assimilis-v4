"""Shared OAuth helpers: refresh-before-expiry and JWT claims. Tokens never leave the server."""
from __future__ import annotations

import base64
import json
from typing import Awaitable, Callable

from core.brain_pool.adapters.base import AdapterContext
from core.brain_pool.errors import AuthError

SKEW_SECONDS = 300


def jwt_claims(token: str) -> dict:
    try:
        part = token.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
    except (IndexError, ValueError):
        return {}


def expired(secret: dict, ctx: AdapterContext) -> bool:
    exp = secret.get("expires_at")
    return bool(exp) and ctx.now() >= float(exp) - SKEW_SECONDS


async def fresh_secret(secret: dict, ctx: AdapterContext,
                       refresh: Callable[[dict], Awaitable[dict]]) -> dict:
    """Return a usable secret, refreshing (and persisting) it when it is about to expire."""
    if not secret.get("access_token"):
        raise AuthError("account has no access token; re-link it")
    if not expired(secret, ctx):
        return secret
    if not secret.get("refresh_token"):
        raise AuthError("access token expired and no refresh token stored; re-link the account")
    new = await refresh(secret)
    merged = {**secret, **new}
    ctx.save_secret(merged)
    return merged
