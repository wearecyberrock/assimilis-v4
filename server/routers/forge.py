"""Tool / MCP Forge API: /api/forge/*. Scaffold, validate, register, and hot-mount tools without restart."""
from __future__ import annotations

import asyncio

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route


def routes(state) -> list[Route]:
    async def list_forge(_req: Request):
        return JSONResponse(state.forge.list_all())

    async def create_mcp(req: Request):
        b = await req.json()
        try:
            res = await asyncio.to_thread(
                state.forge.create_mcp, b.get("id", ""), description=b.get("description", ""),
                tools=b.get("tools"), code=b.get("code"), mount=bool(b.get("mount", True)))
        except (ValueError, SyntaxError) as e:
            return JSONResponse({"error": str(e)}, 400)
        except RuntimeError as e:
            return JSONResponse({"error": str(e)}, 422)
        return JSONResponse(res, 201)

    async def create_cli(req: Request):
        b = await req.json()
        try:
            res = await asyncio.to_thread(
                state.forge.create_cli, b.get("id", ""), description=b.get("description", ""),
                code=b.get("code"), mount=bool(b.get("mount", True)))
        except (ValueError, SyntaxError) as e:
            return JSONResponse({"error": str(e)}, 400)
        except RuntimeError as e:
            return JSONResponse({"error": str(e)}, 422)
        return JSONResponse(res, 201)

    async def create_canvas(req: Request):
        b = await req.json()
        if not isinstance(b.get("html"), str):
            return JSONResponse({"error": "html string required"}, 400)
        try:
            res = await asyncio.to_thread(
                state.forge.create_canvas_object, b.get("id", ""), title=b.get("title"),
                html=b["html"], owner=b.get("owner"), x=float(b.get("x", 0)), y=float(b.get("y", 0)))
        except ValueError as e:
            return JSONResponse({"error": str(e)}, 400)
        return JSONResponse(res, 201)

    async def harnesses(req: Request):
        if req.method == "POST":
            b = await req.json()
            try:
                res = await asyncio.to_thread(
                    state.forge.register_harness, b.get("id", ""), name=b.get("name"), path=b.get("path"),
                    command=b.get("command"), url=b.get("url"), canvas_kind=b.get("canvas_kind"),
                    description=b.get("description"), env=b.get("env"),
                    project_canvas=bool(b.get("project_canvas", True)))
            except ValueError as e:
                return JSONResponse({"error": str(e)}, 400)
            except RuntimeError as e:
                return JSONResponse({"error": str(e)}, 422)
            return JSONResponse(res, 201)
        return JSONResponse({"harnesses": state.forge.list_all()["harnesses"]})

    async def remove_item(req: Request):
        try:
            ok = state.forge.remove(req.path_params["fid"])
        except ValueError as e:
            return JSONResponse({"error": str(e)}, 400)
        return JSONResponse({"ok": ok}, 200 if ok else 404)

    return [
        Route("/api/forge", list_forge),
        Route("/api/forge/mcp", create_mcp, methods=["POST"]),
        Route("/api/forge/cli", create_cli, methods=["POST"]),
        Route("/api/forge/canvas", create_canvas, methods=["POST"]),
        Route("/api/forge/harnesses", harnesses, methods=["GET", "POST"]),
        Route("/api/forge/{fid}", remove_item, methods=["DELETE"]),
    ]
