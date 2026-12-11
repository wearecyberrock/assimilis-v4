"""ONE adapter for every OpenAI-compatible endpoint: OpenRouter, OpenAI, Anthropic/Gemini compat layers, Groq,
and local servers (Ollama, LM Studio, vLLM, llama.cpp). The account's `base_url` decides which one."""
from __future__ import annotations

import httpx

from core.brain_pool.adapters.base import Adapter, AdapterContext, raise_for_status
from core.brain_pool.errors import UpstreamError

PASSTHROUGH = ("messages", "tools", "tool_choice", "temperature", "top_p", "max_tokens", "max_completion_tokens",
               "stop", "response_format", "seed", "reasoning_effort", "parallel_tool_calls", "frequency_penalty",
               "presence_penalty")


class OpenAICompat(Adapter):
    name = "openai_compat"
    description = "Any OpenAI-compatible endpoint (API key or local)"

    async def complete(self, account: dict, secret: dict, request: dict, ctx: AdapterContext) -> dict:
        base = (account.get("base_url") or "https://api.openai.com/v1").rstrip("/")
        body = {k: request[k] for k in PASSTHROUGH if request.get(k) is not None}
        body["model"] = request["model"]
        body["stream"] = False
        headers = {"Content-Type": "application/json"}
        if secret.get("api_key"):
            headers["Authorization"] = f"Bearer {secret['api_key']}"
        headers.update(account.get("extra", {}).get("headers", {}))
        try:
            async with httpx.AsyncClient(timeout=ctx.timeout) as client:
                r = await client.post(f"{base}/chat/completions", json=body, headers=headers)
        except httpx.HTTPError as e:
            raise UpstreamError(f"{type(e).__name__}: {e}") from e
        if r.status_code >= 400:
            raise_for_status(r.status_code, r.text, r.headers)
        try:
            data = r.json()
            data["choices"][0]["message"]
        except (ValueError, KeyError, IndexError, TypeError) as e:
            raise UpstreamError(f"malformed completion: {r.text[:200]}") from e
        return data
