"""MCP over HTTP: POST /mcp with a JSON-RPC 2.0 message (or a batch). Same tools and answers as the stdio server
(mcp/server.py); the tools call this app in-process, so the caller's own access rules apply (loopback or the token)."""
from __future__ import annotations

import asyncio
import importlib.util
from pathlib import Path

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

_spec = importlib.util.spec_from_file_location("assimilis_mcp_server", Path(__file__).resolve().parents[2] / "mcp" / "server.py")
mcp_server = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mcp_server)  # loaded by path: mcp/ is a plain folder, never the `mcp` package name


def routes(state) -> list[Route]:
    calls = {}

    async def endpoint(req: Request):
        try:
            msg = await req.json()
        except ValueError:
            return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}, 400)
        call = calls.get("app") or calls.setdefault("app", mcp_server.app_call(req.app))
        batch = msg if isinstance(msg, list) else [msg]
        out = [r for r in [await asyncio.to_thread(mcp_server.rpc, m, call) for m in batch] if r is not None]
        if not out:
            return Response(status_code=202)  # only notifications
        return JSONResponse(out if isinstance(msg, list) else out[0])

    return [Route("/mcp", endpoint, methods=["POST"])]
