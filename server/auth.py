"""One login for everything: a local bearer token. Loopback-only unless ASSIMILIS_HOST says otherwise."""
from __future__ import annotations

import hmac
import os
import secrets
from pathlib import Path

from starlette.responses import JSONResponse

from core import paths

OPEN_PATHS = ("/health", "/assimilis-api/v1/link/")  # the Link checks its own device tokens


def server_token() -> str:
    f = Path(paths.data_dir()) / "server.token"
    if not f.exists():
        fd = os.open(f, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as fh:
            fh.write(secrets.token_urlsafe(24))
    return f.read_text().strip()


class TokenAuth:
    """ASGI middleware. Loopback clients pass without a token (desktop); remote clients need the bearer token.
    /brain is the model gateway and does its own key check."""

    def __init__(self, app, token: str | None = None, require_all: bool = False):
        self.app, self.token, self.require_all = app, token or server_token(), require_all

    async def __call__(self, scope, receive, send):
        if scope["type"] in ("http", "websocket") and not scope["path"].startswith(("/brain",) + OPEN_PATHS):
            host = (scope.get("client") or ("", 0))[0]
            local = host in ("127.0.0.1", "::1", "testclient") and not self.require_all
            if not local:
                headers = dict(scope["headers"])
                bearer = headers.get(b"authorization", b"").decode().removeprefix("Bearer ").strip()
                if not bearer:  # the V3 speech engine (ui/core/assimilis-jarvis.js) carries it in its CSRF header
                    bearer = headers.get(b"x-hermes-csrf-token", b"").decode().strip()
                if not bearer:  # browsers: ?token= for SSE/WS
                    qs = scope.get("query_string", b"").decode()
                    bearer = dict(p.split("=", 1) for p in qs.split("&") if "=" in p).get("token", "")
                if not hmac.compare_digest(bearer, self.token):
                    if scope["type"] == "http":
                        await JSONResponse({"error": "unauthorized"}, 401)(scope, receive, send)
                    return
        await self.app(scope, receive, send)
