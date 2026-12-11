"""Brain Pool admin + completion API: /api/brain/*"""
from __future__ import annotations

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from core.brain_pool.errors import AllProvidersFailed
from core.brain_pool.pool import Policy


def routes(state) -> list[Route]:
    async def status(req: Request):
        return JSONResponse(state.router.status())

    async def add_account(req: Request):
        b = await req.json()
        try:
            acc = state.pool.add_account(
                provider=b["provider"], adapter=b["adapter"], kind=b["kind"], tier=b["tier"],
                models=b.get("models", []), owner=b.get("owner"), visibility=b.get("visibility", "private"),
                base_url=b.get("base_url"), label=b.get("label"), secret=b.get("secret"), extra=b.get("extra"),
                cost_in=b.get("cost_in", 0.0), cost_out=b.get("cost_out", 0.0))
        except (KeyError, ValueError) as e:
            return JSONResponse({"error": f"invalid account: {e}"}, 400)
        return JSONResponse(acc, 201)

    async def account(req: Request):
        aid = req.path_params["aid"]
        if not state.pool.get(aid):
            return JSONResponse({"error": "not found"}, 404)
        if req.method == "DELETE":
            state.pool.remove_account(aid)
            return JSONResponse({"ok": True})
        if req.method == "POST":  # update flags / clear cooldown
            b = await req.json()
            if b.pop("clear_cooldown", False):
                state.pool.clear_cooldown(aid)
            return JSONResponse(state.pool.update(aid, **b))
        return JSONResponse(state.pool.public(aid))

    async def complete(req: Request):
        b = await req.json()
        policy = Policy.from_dict(b.pop("policy", None))
        try:
            resp, meta = await state.router.complete(b, policy)
        except AllProvidersFailed as e:
            return JSONResponse({"error": str(e), "attempts": e.attempts}, 503)
        return JSONResponse({"response": resp, "meta": meta})

    return [Route("/api/brain/status", status), Route("/api/brain/accounts", add_account, methods=["POST"]),
            Route("/api/brain/accounts/{aid}", account, methods=["GET", "POST", "DELETE"]),
            Route("/api/brain/complete", complete, methods=["POST"])]
