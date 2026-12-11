"""Vault API: /api/memory/*  (facts, recall, rules). The teaching loop writes through here."""
from __future__ import annotations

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

    return [Route("/api/memory/facts", facts, methods=["GET", "POST"]), Route("/api/memory/recall", recall),
            Route("/api/memory/rules", rules, methods=["GET", "POST"])]
