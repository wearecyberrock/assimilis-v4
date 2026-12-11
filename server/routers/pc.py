"""PC Hands: /api/pc/*. The shared browser session (behind the `browser` flag in data/hands.json, on by default).

GET  /api/pc/browser/shot           JPEG of the page; 404 while no browser runs (the canvas card says so)
GET  /api/pc/browser                {running, title, url}
POST /api/pc/browser/start          {headless?: true}
POST /api/pc/browser/stop
POST /api/pc/browser/action         {action: goto|click|type|key|scroll|back|text|links, ...}
"""
from __future__ import annotations

import asyncio
import json

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from core import paths


def enabled() -> bool:
    try:
        return bool(json.loads((paths.data_dir() / "hands.json").read_text("utf-8")).get("browser", True))
    except (OSError, ValueError):
        return True


def routes(state) -> list[Route]:
    holder: dict = {}

    def browser():
        if "b" not in holder:
            from core.hands.browser import Browser
            holder["b"] = Browser()
        return holder["b"]

    def off():
        return JSONResponse({"error": "PC Hands (browser) is switched off"}, 403)

    async def shot(_req: Request):
        if not enabled():
            return off()
        try:
            img = await asyncio.to_thread(browser().shot)
        except (OSError, RuntimeError) as e:
            return JSONResponse({"error": str(e)}, 502)
        if img is None:
            return JSONResponse({"error": "no browser running"}, 404)
        return Response(img, media_type="image/jpeg", headers={"cache-control": "no-store"})

    async def info(_req: Request):
        b = browser()
        running = await asyncio.to_thread(b.running)
        return JSONResponse({"enabled": enabled(), "running": running, **((await asyncio.to_thread(b.info)) if running else {})})

    async def start(req: Request):
        if not enabled():
            return off()
        b = await req.json() if req.headers.get("content-length") not in (None, "0") else {}
        try:
            return JSONResponse(await asyncio.to_thread(browser().start, bool(b.get("headless", True))))
        except RuntimeError as e:
            return JSONResponse({"error": str(e)}, 503)

    async def stop(_req: Request):
        return JSONResponse({"ok": await asyncio.to_thread(browser().stop)})

    async def action(req: Request):
        if not enabled():
            return off()
        b = await req.json()
        act = b.pop("action", "")
        b.pop("session", None)
        try:
            return JSONResponse(await asyncio.to_thread(browser().act, act, **b))
        except ValueError as e:
            return JSONResponse({"error": str(e)}, 400)
        except RuntimeError as e:
            return JSONResponse({"error": str(e)}, 503)

    return [Route("/api/pc/browser/shot", shot), Route("/api/pc/browser", info),
            Route("/api/pc/browser/start", start, methods=["POST"]), Route("/api/pc/browser/stop", stop, methods=["POST"]),
            Route("/api/pc/browser/action", action, methods=["POST"])]
