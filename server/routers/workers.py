"""CLI workers: /api/workers. Which coding CLIs this machine has, whether they are signed in, and their on/off flag.

GET  /api/workers                 [{id, label, enabled, installed, signed_in, state}]   state: ready|sign-in|missing|off
POST /api/workers/{id}/flag       {on: bool}
"""
from __future__ import annotations

import asyncio

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from core import workers


def routes(state) -> list[Route]:
    async def status(_req: Request):
        return JSONResponse({"workers": await asyncio.to_thread(workers.status)})

    async def flag(req: Request):
        b = await req.json()
        try:
            return JSONResponse({"flags": workers.set_flag(req.path_params["wid"], bool(b.get("on")))})
        except KeyError:
            return JSONResponse({"error": "unknown worker"}, 404)

    return [Route("/api/workers", status), Route("/api/workers/{wid}/flag", flag, methods=["POST"])]
