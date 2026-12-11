"""Vault API: /api/memory/*  (facts, recall, rules). The teaching loop writes through here.

POST /api/memory/dream     run a memory-dreaming pass now -> its report
GET  /api/memory/dream     the last report
The server also dreams on its own every `ASSIMILIS_DREAM_HOURS` (default 24; 0 turns it off), checked hourly."""
from __future__ import annotations

import asyncio
import json
import os
import time

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route


def routes(state) -> list[Route]:
    v = lambda: state.vault  # noqa: E731

    async def facts(req: Request):
        if req.method == "POST":
            b = await req.json()
            if not str(b.get("text", "")).strip():
                return JSONResponse({"error": "text required"}, 400)
            return JSONResponse(v().remember(b["text"], b.get("owner"), b.get("tags")), 201)
        return JSONResponse({"facts": v().facts()})

    async def recall(req: Request):
        q = req.query_params
        return JSONResponse({"results": v().recall(q.get("q", ""), int(q.get("k", 5)), q.get("requester"))})

    async def rules(req: Request):
        if req.method == "POST":
            b = await req.json()
            if not str(b.get("rule", "")).strip():
                return JSONResponse({"error": "rule required"}, 400)
            return JSONResponse(v().add_rule(b["rule"], b.get("owner"), b.get("scope", "global"), b.get("source")), 201)
        return JSONResponse({"rules": v().rules(req.query_params.get("scope"))})

    def dreamer():
        from core.memory.memory_dream import Dreamer
        return Dreamer(state.vault)

    async def dream(req: Request):
        if req.method == "POST":
            return JSONResponse(await asyncio.to_thread(lambda: dreamer().dream()))
        last = state.vault.dir / "dream" / "last.json"
        return JSONResponse(json.loads(last.read_text("utf-8")) if last.exists() else {"ts": None})

    async def nightly():  # dream when the last pass is older than the interval; checked hourly
        hours = float(os.environ.get("ASSIMILIS_DREAM_HOURS", "24") or 0)
        while hours > 0:
            last = state.vault.dir / "dream" / "last.json"
            ts = json.loads(last.read_text("utf-8")).get("ts", 0) if last.exists() else 0
            if time.time() - ts >= hours * 3600:
                try:
                    await asyncio.to_thread(lambda: dreamer().dream())
                except Exception:  # noqa: BLE001 - a bad pass is retried next hour, never stops the server
                    pass
            await asyncio.sleep(3600)

    state.background.append(nightly)
    return [Route("/api/memory/facts", facts, methods=["GET", "POST"]), Route("/api/memory/recall", recall),
            Route("/api/memory/rules", rules, methods=["GET", "POST"]),
            Route("/api/memory/dream", dream, methods=["GET", "POST"])]
