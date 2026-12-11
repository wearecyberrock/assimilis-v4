"""The Brain Pool as ONE OpenAI-compatible endpoint (/v1/chat/completions, /v1/models).

Hermes points at this as its `custom` provider, so every model call it makes is routed, failed over and
costed by the pool. Hermes always streams, so a finished completion is replayed as SSE chunks.
"""
from __future__ import annotations

import hmac
import json
import os
import secrets
import time
from pathlib import Path

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

from core import paths
from core.brain_pool.errors import AllProvidersFailed
from core.brain_pool.pool import Policy
from core.tpu_mpu.slim import slim
from core.brain_pool.router import Router

LOOPBACK = {"127.0.0.1", "::1", "localhost", "testclient"}


def gateway_key(directory: Path | None = None) -> str:
    """Server-local bearer key (mode 0600). Created on first use."""
    f = (Path(directory) if directory else paths.sub("brain_pool")) / "gateway.key"
    if not f.exists():
        fd = os.open(f, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as fh:
            fh.write(secrets.token_urlsafe(32))
    return f.read_text().strip()


def sse_chunks(resp: dict):
    """Replay a finished chat.completion as OpenAI streaming chunks."""
    choice, base = resp["choices"][0], {"id": resp["id"], "object": "chat.completion.chunk",
                                         "created": resp["created"], "model": resp["model"]}
    msg = choice["message"]

    def chunk(delta: dict, finish=None, extra: dict | None = None) -> str:
        c = {**base, "choices": [{"index": 0, "delta": delta, "finish_reason": finish}], **(extra or {})}
        return f"data: {json.dumps(c)}\n\n"

    yield chunk({"role": "assistant", "content": ""})
    text = msg.get("content") or ""
    for i in range(0, len(text), 256):
        yield chunk({"content": text[i:i + 256]})
    for i, tc in enumerate(msg.get("tool_calls") or []):
        yield chunk({"tool_calls": [{"index": i, "id": tc["id"], "type": "function",
                                     "function": {"name": tc["function"]["name"], "arguments": ""}}]})
        yield chunk({"tool_calls": [{"index": i, "function": {"arguments": tc["function"]["arguments"]}}]})
    yield chunk({}, choice.get("finish_reason") or "stop")
    yield f"data: {json.dumps({**base, 'choices': [], 'usage': resp.get('usage', {})})}\n\n"
    yield "data: [DONE]\n\n"


class Gateway:
    def __init__(self, router: Router, key: str | None = None, allow_remote: bool = False):
        self.router, self.key, self.allow_remote = router, key or gateway_key(), allow_remote
        self.run_policies: dict[str, Policy] = {}
        self.run_meta: dict[str, list[dict]] = {}

    def register_run(self, policy: Policy | None) -> str:
        """Create a per-run token. Used as the API key suffix so policy rides along with Hermes's own calls."""
        token = secrets.token_hex(6)
        policy = policy or Policy()
        policy.run = policy.run or token  # the ledger groups this run's calls under it
        self.run_policies[token] = policy
        self.run_meta[token] = []
        return token

    def finish_run(self, token: str) -> list[dict]:
        self.run_policies.pop(token, None)
        return self.run_meta.pop(token, [])

    def _auth(self, req: Request) -> tuple[bool, str | None]:
        if not self.allow_remote and (req.client is None or req.client.host not in LOOPBACK):
            return False, None
        bearer = req.headers.get("authorization", "").removeprefix("Bearer ").strip()
        key, _, token = bearer.partition(".")
        return hmac.compare_digest(key, self.key), token or None

    async def models(self, req: Request) -> JSONResponse:
        ok, _ = self._auth(req)
        if not ok:
            return JSONResponse({"error": {"message": "unauthorized"}}, 401)
        ids = ["auto", "tier:local", "tier:cheap", "tier:frontier"]
        for a in self.router.pool.list():
            ids += [f"@{a['provider']}#{a['id']}:{m}" for m in a["models"]]
        return JSONResponse({"object": "list", "data": [{"id": i, "object": "model", "owned_by": "assimilis"} for i in ids]})

    async def chat(self, req: Request):
        ok, token = self._auth(req)
        if not ok:
            return JSONResponse({"error": {"message": "unauthorized"}}, 401)
        try:
            body = await req.json()
            assert isinstance(body.get("messages"), list)
        except (ValueError, AssertionError):
            return JSONResponse({"error": {"message": "invalid request body"}}, 400)
        policy = self.run_policies.get(token or "") or Policy.from_dict(
            json.loads(req.headers["x-assimilis-policy"]) if "x-assimilis-policy" in req.headers else None)
        want_stream = bool(body.get("stream"))
        tpu = self.router.config.get("tpu") or {}
        slimmed = None
        if tpu.get("slim", True):  # TPU: cheaper prompts and loop nudges before routing
            slimmed = slim(body["messages"], tpu.get("keep_recent", 6), tpu.get("max_tool_chars", 1500), tpu.get("loop_repeat", 3))
            body = {**body, "messages": slimmed.messages}
            policy.saved_tokens, policy.nudge = slimmed.saved_tokens, slimmed.nudge
        try:
            resp, meta = await self.router.complete(body, policy)
        except AllProvidersFailed as e:
            # Nothing was even tried (no account serves this tier): 424 so the agent stops instead of backing off.
            return JSONResponse({"error": {"message": str(e), "type": "all_providers_failed",
                                           "attempts": e.attempts}}, 503 if e.attempts else 424)
        if token in self.run_meta:
            self.run_meta[token].append(meta)
            self.run_policies[token].stick = self.run_policies[token].stick or meta["provider"]
        headers = {"x-assimilis-account": meta["account"], "x-assimilis-provider": meta["provider"]}
        if want_stream:
            return StreamingResponse(sse_chunks(resp), media_type="text/event-stream", headers=headers)
        return JSONResponse(resp, headers=headers)

    def app(self) -> Starlette:
        return Starlette(routes=[Route("/v1/models", self.models), Route("/v1/chat/completions", self.chat, methods=["POST"])])
