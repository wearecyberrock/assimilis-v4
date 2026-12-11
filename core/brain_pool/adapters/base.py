"""Adapter contract. Every provider lives in its own module and speaks OpenAI chat-completions *outward*.

`complete()` takes an OpenAI chat request dict and returns an OpenAI chat.completion dict. Adapters never
stream to the caller; the gateway turns the finished message into SSE (Hermes always asks for a stream).
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

from core.brain_pool.errors import AuthError, BadRequest, RateLimited, UpstreamError

QUOTA_WORDS = ("quota", "rate limit", "rate_limit", "overloaded", "resource_exhausted", "too many requests",
               "usage limit", "insufficient_quota", "credit balance")


@dataclass
class AdapterContext:
    timeout: float = 120.0
    save_secret: Callable[[dict], None] = lambda s: None
    now: Callable[[], float] = time.time
    extra: dict = field(default_factory=dict)


class Adapter:
    name = "base"
    supports_tools = True
    description = ""

    async def complete(self, account: dict, secret: dict, request: dict, ctx: AdapterContext) -> dict:
        raise NotImplementedError


def raise_for_status(status: int, body: str, headers: Any = None) -> None:
    """Map an upstream HTTP failure onto the router's error types."""
    low = (body or "").lower()
    retry = None
    if headers is not None:
        raw = headers.get("retry-after")
        try:
            retry = float(raw) if raw else None
        except ValueError:
            retry = None
    msg = f"HTTP {status}: {(body or '')[:300]}"
    if status == 429 or (status in (402, 403, 529) and any(w in low for w in QUOTA_WORDS)):
        raise RateLimited(msg, retry_after=retry, status=status)
    if status in (401, 403):
        raise AuthError(msg, status)
    if status >= 500:
        raise UpstreamError(msg, status)
    raise BadRequest(msg, status)


def completion(model: str, text: str | None, tool_calls: list[dict] | None, usage: dict | None,
               finish: str | None = None) -> dict:
    """Build an OpenAI chat.completion dict."""
    msg: dict[str, Any] = {"role": "assistant", "content": text if text else None}
    if tool_calls:
        msg["tool_calls"] = tool_calls
    u = usage or {}
    pt, ct = int(u.get("prompt_tokens", 0)), int(u.get("completion_tokens", 0))
    return {
        "id": f"chatcmpl-{int(time.time() * 1000):x}", "object": "chat.completion", "created": int(time.time()),
        "model": model,
        "choices": [{"index": 0, "message": msg, "finish_reason": finish or ("tool_calls" if tool_calls else "stop")}],
        "usage": {"prompt_tokens": pt, "completion_tokens": ct, "total_tokens": pt + ct},
    }


def text_of(content: Any) -> str:
    """Flatten OpenAI message content (str | list of parts) to text."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    return "".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") in ("text", "input_text"))
