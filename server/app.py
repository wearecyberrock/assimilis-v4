"""The Assimilis server. Small routers under server/routers/, each < 400 lines. Starts in well under 3 seconds."""
from __future__ import annotations

import importlib
import logging
import os
import time

from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.responses import JSONResponse
from starlette.routing import Mount, Route

from server.auth import TokenAuth
from server.state import State

log = logging.getLogger("assimilis")
ROUTERS = ("brain", "memory", "world", "delegation", "jobs", "workers", "team", "forge", "hes", "pc")  # modules that exist are mounted


def create_app(state: State | None = None) -> Starlette:
    t0 = time.time()
    state = state or State(base_url=f"http://127.0.0.1:{os.environ.get('ASSIMILIS_PORT', '8780')}")
    routes, loaded = [], []
    for name in ROUTERS:
        try:
            mod = importlib.import_module(f"server.routers.{name}")
        except ModuleNotFoundError as e:
            if e.name != f"server.routers.{name}":
                log.warning("router %s skipped: %s", name, e)
            continue
        except Exception as e:  # noqa: BLE001 - one broken router never stops the server
            log.warning("router %s skipped: %s", name, e)
            continue
        routes += mod.routes(state)
        loaded.append(name)

    async def health(_):
        return JSONResponse({"ok": True, "routers": loaded, "boot_ms": int((time.time() - t0) * 1000)})

    routes.append(Route("/health", health))
    routes.append(Mount("/brain", app=state.gateway.app()))  # OpenAI-compatible endpoint for Hermes
    static = os.path.join(os.path.dirname(__file__), "..", "ui")
    if os.path.isdir(static):
        from starlette.staticfiles import StaticFiles
        routes.append(Mount("/", app=StaticFiles(directory=static, html=True)))
    app = Starlette(routes=routes, middleware=[Middleware(TokenAuth)])
    app.state.assimilis = state
    return app


def main() -> None:
    import uvicorn
    host, port = os.environ.get("ASSIMILIS_HOST", "127.0.0.1"), int(os.environ.get("ASSIMILIS_PORT", "8780"))
    uvicorn.run(create_app(), host=host, port=port, log_level="info")


if __name__ == "__main__":
    main()
