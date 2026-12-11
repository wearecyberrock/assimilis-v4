"""Roamies Companion API: /companion, /api/companion/*, and OpenAI-compatible Companion Door."""
from __future__ import annotations

import asyncio
import json

from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, StreamingResponse
from starlette.routing import Route

from core import paths
from core.brain_pool.errors import AllProvidersFailed
from core.brain_pool.pool import Policy


def routes(state) -> list[Route]:
    html_path = paths.ROOT / "ui" / "companion" / "companion.html"

    async def page(_req: Request):
        if not html_path.is_file():
            return JSONResponse({"error": "companion UI missing"}, 404)
        return FileResponse(html_path, media_type="text/html")

    async def status(_req: Request):
        return JSONResponse(state.companion.status())

    async def float_window(req: Request):
        b = await req.json() if req.headers.get("content-length") not in (None, "0") else {}
        res = await asyncio.to_thread(state.companion.launch_float, b.get("port"))
        return JSONResponse(res, 200 if res.get("ok") else 503)

    async def delegate(req: Request):
        b = await req.json()
        task = str(b.get("task") or b.get("message") or b.get("prompt") or "").strip()
        if not task:
            return JSONResponse({"error": "task or message required"}, 400)
        res = await state.companion.delegate(
            task, owner=b.get("owner"), speak=bool(b.get("speak", True)),
            remember=bool(b.get("remember", False)), toolsets=b.get("toolsets"),
            session_id=b.get("session_id"), policy=b.get("policy"))
        return JSONResponse(res, 200 if res["ok"] else 502)

    async def act(req: Request):
        b = await req.json()
        kind = str(b.get("kind") or b.get("action") or "").strip()
        payload = {k: v for k, v in b.items() if k not in ("kind", "action")}
        try:
            ev = state.companion.emit(kind, payload)
        except ValueError as e:
            return JSONResponse({"error": str(e)}, 400)
        return JSONResponse({"ok": True, "event": ev})

    async def events(req: Request):
        last_seq = int(req.query_params.get("since", "0") or 0)

        async def stream():
            nonlocal last_seq
            yield f"event: hello\ndata: {json.dumps(state.companion.status())}\n\n"
            for _ in range(7200):
                batch = state.companion.events_since(last_seq)
                for ev in batch:
                    last_seq = ev["seq"]
                    yield f"event: {ev['kind']}\ndata: {json.dumps(ev)}\n\n"
                if await req.is_disconnected():
                    return
                await asyncio.sleep(0.25)

        return StreamingResponse(stream(), media_type="text/event-stream", headers={"cache-control": "no-cache"})

    # OpenAI-compatible Companion Door so native Tauri/desktop Roamies can also plug straight into Assimilis V4
    async def door_models(_req: Request):
        accounts = state.pool.list()
        models = sorted({m for a in accounts for m in a.get("models", [])} | {"auto", "assimilis-companion"})
        return JSONResponse({"object": "list", "data": [{"id": m, "object": "model", "owned_by": "assimilis"} for m in models]})

    async def door_completions(req: Request):
        b = await req.json()
        policy = Policy.from_dict(b.pop("policy", None))
        try:
            resp, _meta = await state.router.complete(b, policy)
        except AllProvidersFailed as e:
            return JSONResponse({"error": {"message": str(e), "type": "server_error", "attempts": e.attempts}}, 503)
        return JSONResponse(resp)

    return [
        Route("/companion", page),
        Route("/api/companion/state", status),
        Route("/api/companion/float", float_window, methods=["POST"]),
        Route("/api/companion/delegate", delegate, methods=["POST"]),
        Route("/api/companion/chat", delegate, methods=["POST"]),
        Route("/api/companion/act", act, methods=["POST"]),
        Route("/api/companion/events", events),
        Route("/api/companion/v1/models", door_models),
        Route("/api/companion/v1/chat/completions", door_completions, methods=["POST"]),
    ]
