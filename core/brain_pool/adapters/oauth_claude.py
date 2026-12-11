"""Claude subscription (OAuth / setup-token). Speaks Anthropic Messages with the OAuth beta header."""
from __future__ import annotations

import json

import httpx

from core.brain_pool.adapters._oauth import fresh_secret
from core.brain_pool.adapters.base import Adapter, AdapterContext, completion, raise_for_status, text_of
from core.brain_pool.errors import AuthError, UpstreamError

CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e"
TOKEN_URLS = ["https://platform.claude.com/v1/oauth/token", "https://console.anthropic.com/v1/oauth/token"]
BASE_URL = "https://api.anthropic.com"
IDENTITY = "You are Claude Code, Anthropic's official CLI for Claude."
BETAS = "claude-code-20250219,oauth-2025-04-20"
STOP = {"end_turn": "stop", "stop_sequence": "stop", "max_tokens": "length", "tool_use": "tool_calls"}


def to_messages(request: dict) -> dict:
    """OpenAI chat request -> Anthropic Messages request."""
    system, out = [{"type": "text", "text": IDENTITY}], []

    def push(role: str, blocks: list[dict]) -> None:
        if out and out[-1]["role"] == role:
            out[-1]["content"].extend(blocks)  # Anthropic wants strictly alternating roles
        else:
            out.append({"role": role, "content": blocks})

    for m in request["messages"]:
        role = m.get("role")
        if role in ("system", "developer"):
            if text_of(m.get("content")):
                system.append({"type": "text", "text": text_of(m["content"])})
        elif role == "user":
            push("user", [{"type": "text", "text": text_of(m.get("content")) or "."}])
        elif role == "assistant":
            blocks = [{"type": "text", "text": text_of(m["content"])}] if text_of(m.get("content")) else []
            for tc in m.get("tool_calls") or []:
                try:
                    args = json.loads(tc["function"].get("arguments") or "{}")
                except ValueError:
                    args = {}
                blocks.append({"type": "tool_use", "id": tc["id"], "name": tc["function"]["name"], "input": args})
            push("assistant", blocks or [{"type": "text", "text": "."}])
        elif role == "tool":
            push("user", [{"type": "tool_result", "tool_use_id": m.get("tool_call_id"),
                           "content": text_of(m.get("content"))}])
    body = {"model": request["model"], "system": system, "messages": out,
            "max_tokens": request.get("max_tokens") or request.get("max_completion_tokens") or 8192}
    for k in ("temperature", "top_p"):
        if request.get(k) is not None:
            body[k] = request[k]
    if request.get("stop"):
        body["stop_sequences"] = [request["stop"]] if isinstance(request["stop"], str) else request["stop"]
    if request.get("tools"):
        body["tools"] = [{"name": t["function"]["name"], "description": t["function"].get("description", ""),
                          "input_schema": t["function"].get("parameters", {"type": "object", "properties": {}})}
                         for t in request["tools"]]
    return body


def from_messages(model: str, data: dict) -> dict:
    text, calls = [], []
    for b in data.get("content", []):
        if b.get("type") == "text":
            text.append(b.get("text", ""))
        elif b.get("type") == "tool_use":
            calls.append({"id": b["id"], "type": "function",
                          "function": {"name": b["name"], "arguments": json.dumps(b.get("input", {}))}})
    u = data.get("usage", {})
    usage = {"prompt_tokens": u.get("input_tokens", 0) + u.get("cache_read_input_tokens", 0),
             "completion_tokens": u.get("output_tokens", 0)}
    return completion(model, "".join(text), calls, usage, STOP.get(data.get("stop_reason"), "stop"))


class OAuthClaude(Adapter):
    name = "oauth_claude"
    description = "Claude subscription via OAuth / setup-token"

    async def refresh(self, secret: dict, urls: list[str], now) -> dict:
        last = 0
        async with httpx.AsyncClient(timeout=30) as c:
            for url in urls:
                r = await c.post(url, json={"grant_type": "refresh_token", "refresh_token": secret["refresh_token"],
                                            "client_id": CLIENT_ID})
                last = r.status_code
                if r.status_code < 400:
                    d = r.json()
                    return {"access_token": d["access_token"],
                            "refresh_token": d.get("refresh_token", secret["refresh_token"]),
                            "expires_at": now() + float(d.get("expires_in", 3600))}
        raise AuthError(f"claude token refresh failed: HTTP {last}", last)

    async def complete(self, account: dict, secret: dict, request: dict, ctx: AdapterContext) -> dict:
        urls = [account.get("extra", {}).get("token_url")] if account.get("extra", {}).get("token_url") else TOKEN_URLS

        async def refresh(s: dict) -> dict:
            return await self.refresh(s, urls, ctx.now)

        secret = await fresh_secret(secret, ctx, refresh)
        base = (account.get("base_url") or BASE_URL).rstrip("/")
        headers = {"Authorization": f"Bearer {secret['access_token']}", "anthropic-version": "2023-06-01",
                   "anthropic-beta": BETAS, "x-app": "cli", "User-Agent": "claude-cli/2.1.332 (external, cli)",
                   "Content-Type": "application/json"}
        try:
            async with httpx.AsyncClient(timeout=ctx.timeout) as c:
                r = await c.post(f"{base}/v1/messages", json=to_messages(request), headers=headers)
        except httpx.HTTPError as e:
            raise UpstreamError(f"{type(e).__name__}: {e}") from e
        if r.status_code >= 400:
            raise_for_status(r.status_code, r.text, r.headers)
        return from_messages(request["model"], r.json())
