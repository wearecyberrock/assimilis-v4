"""ChatGPT/Codex subscription (OAuth). Speaks the Codex backend Responses API; exposes chat-completions."""
from __future__ import annotations

import json

import httpx

from core.brain_pool.adapters._oauth import fresh_secret, jwt_claims
from core.brain_pool.adapters.base import Adapter, AdapterContext, completion, raise_for_status, text_of
from core.brain_pool.errors import AuthError, UpstreamError

CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann"
TOKEN_URL = "https://auth.openai.com/oauth/token"
BASE_URL = "https://chatgpt.com/backend-api/codex"


def to_responses(request: dict) -> dict:
    """OpenAI chat request -> Codex Responses request."""
    instructions, items = [], []
    for m in request["messages"]:
        role = m.get("role")
        if role in ("system", "developer"):
            instructions.append(text_of(m.get("content")))
        elif role == "user":
            items.append({"type": "message", "role": "user",
                          "content": [{"type": "input_text", "text": text_of(m.get("content"))}]})
        elif role == "assistant":
            if text_of(m.get("content")):
                items.append({"type": "message", "role": "assistant",
                              "content": [{"type": "output_text", "text": text_of(m.get("content"))}]})
            for tc in m.get("tool_calls") or []:
                items.append({"type": "function_call", "call_id": tc["id"], "name": tc["function"]["name"],
                              "arguments": tc["function"].get("arguments") or "{}"})
        elif role == "tool":
            items.append({"type": "function_call_output", "call_id": m.get("tool_call_id"),
                          "output": text_of(m.get("content"))})
    body = {"model": request["model"], "instructions": "\n\n".join(i for i in instructions if i) or "You are helpful.",
            "input": items, "store": False, "stream": True}
    if request.get("tools"):
        body["tools"] = [{"type": "function", "name": t["function"]["name"],
                         "description": t["function"].get("description", ""),
                         "parameters": t["function"].get("parameters", {"type": "object", "properties": {}})}
                        for t in request["tools"]]
        body["tool_choice"] = request.get("tool_choice") or "auto"
    return body


def parse_sse(lines) -> tuple[str, list[dict], dict]:
    text, calls, usage = [], [], {}
    for line in lines:
        if not line.startswith("data:"):
            continue
        raw = line[5:].strip()
        if not raw or raw == "[DONE]":
            continue
        try:
            ev = json.loads(raw)
        except ValueError:
            continue
        t = ev.get("type", "")
        if t == "response.output_text.delta":
            text.append(ev.get("delta", ""))
        elif t == "response.output_item.done" and ev.get("item", {}).get("type") == "function_call":
            it = ev["item"]
            calls.append({"id": it.get("call_id") or it.get("id"), "type": "function",
                          "function": {"name": it["name"], "arguments": it.get("arguments") or "{}"}})
        elif t == "response.completed":
            u = ev.get("response", {}).get("usage", {})
            usage = {"prompt_tokens": u.get("input_tokens", 0), "completion_tokens": u.get("output_tokens", 0)}
        elif t in ("response.failed", "error"):
            msg = json.dumps(ev.get("response", {}).get("error") or ev.get("error") or ev)[:300]
            raise UpstreamError(f"codex stream failed: {msg}")
    return "".join(text), calls, usage


class OAuthCodex(Adapter):
    name = "oauth_codex"
    description = "ChatGPT / Codex subscription via OAuth"

    @staticmethod
    async def refresh(secret: dict, token_url: str, now) -> dict:
        async with httpx.AsyncClient(timeout=30) as c:
            r = await c.post(token_url, json={"grant_type": "refresh_token", "client_id": CLIENT_ID,
                                              "refresh_token": secret["refresh_token"]})
        if r.status_code >= 400:
            raise AuthError(f"codex token refresh failed: HTTP {r.status_code}", r.status_code)
        d = r.json()
        return {"access_token": d["access_token"], "refresh_token": d.get("refresh_token", secret["refresh_token"]),
                "expires_at": now() + float(d.get("expires_in", 3600))}

    async def complete(self, account: dict, secret: dict, request: dict, ctx: AdapterContext) -> dict:
        token_url = account.get("extra", {}).get("token_url", TOKEN_URL)

        async def refresh(s: dict) -> dict:
            return await self.refresh(s, token_url, ctx.now)

        secret = await fresh_secret(secret, ctx, refresh)
        base = (account.get("base_url") or BASE_URL).rstrip("/")
        token = secret["access_token"]
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                   "Accept": "text/event-stream", "originator": "codex_cli_rs",
                   "User-Agent": "codex_cli_rs/0.0.0 (Assimilis)", "OpenAI-Beta": "responses=experimental"}
        acct = jwt_claims(token).get("https://api.openai.com/auth", {}).get("chatgpt_account_id")
        if acct:
            headers["ChatGPT-Account-ID"] = acct
        try:
            async with httpx.AsyncClient(timeout=ctx.timeout) as c:
                async with c.stream("POST", f"{base}/responses", json=to_responses(request), headers=headers) as r:
                    if r.status_code >= 400:
                        raise_for_status(r.status_code, (await r.aread()).decode("utf-8", "replace"), r.headers)
                    lines = [ln async for ln in r.aiter_lines()]
        except httpx.HTTPError as e:
            raise UpstreamError(f"{type(e).__name__}: {e}") from e
        text, calls, usage = parse_sse(lines)
        return completion(request["model"], text, calls, usage)
