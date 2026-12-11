"""HTTP JSON-RPC 2.0 MCP transport mounted at POST /mcp."""
from __future__ import annotations

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from core.mcp_tools import PROTOCOL_VERSION, SERVER_INFO, handle_jsonrpc


def routes(state) -> list[Route]:
    async def mcp_endpoint(req: Request):
        if req.method == "GET":
            return JSONResponse({
                "ok": True, "transport": "http-jsonrpc", "endpoint": "/mcp",
                "protocolVersion": PROTOCOL_VERSION, "serverInfo": SERVER_INFO,
                "tools": len(state.mcp_tools.names()),
            })
        try:
            body = await req.json()
        except ValueError as e:
            return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": f"Parse error: {e}"}}, 400)
        resp = await handle_jsonrpc(body, state.mcp_tools)
        if resp is None:
            return Response(status_code=202)
        return JSONResponse(resp)

    return [Route("/mcp", mcp_endpoint, methods=["GET", "POST"])]
