"""HES and the Assimilis Link. Paired phones and other installs borrow this install's models.

Owner (normal sign-in):
  GET    /api/hes/devices                   paired devices
  POST   /api/hes/devices                   {name, platform?, server_url?, fallback_url?} -> {device, code}  (code shown once)
  DELETE /api/hes/devices/{id}              revoke: the link ends at once
  GET    /api/hes/link | POST {lend?, models?}   what this install lends ("assimilis" = the default route, always)

Linked devices (Authorization: Bearer hes_..., same paths as the donor so HES Mobile works unchanged):
  GET  /assimilis-api/v1/link/info
  GET  /assimilis-api/v1/link/v1/models
  POST /assimilis-api/v1/link/v1/chat/completions      (stream true or false; text only, no tool calls)

Adapted from the donor's server/api/assimilis_link.py; turns run on the Brain Pool router with the device owner as
requester, so private accounts stay private and the ledger records the spend.
"""
from __future__ import annotations

import json
import threading

from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

from core import paths
from core.brain_pool.errors import AllProvidersFailed
from core.brain_pool.gateway import sse_chunks
from core.brain_pool.pool import Policy
from core.hes.devices import Devices

DEFAULT_ID = "assimilis"
API_PATH = "/assimilis-api/v1/link/v1"
MAX_BODY = 512 * 1024
_BUSY = threading.BoundedSemaphore(4)  # at most four borrowed turns at once


def _policy_file():
    return paths.sub("hes") / "link.json"


def link_policy() -> dict:
    try:
        raw = json.loads(_policy_file().read_text("utf-8"))
    except (OSError, ValueError):
        raw = {}
    models = [str(m).strip() for m in raw.get("models", []) if str(m).strip() and str(m).strip() != DEFAULT_ID][:50]
    return {"lend": bool(raw.get("lend", True)), "models": models}


def _err(status: int, message: str, kind: str) -> JSONResponse:
    return JSONResponse({"error": {"message": message, "type": kind}}, status)


def routes(state) -> list[Route]:
    devices = Devices()

    # ---------- owner ----------
    async def list_or_pair(req: Request):
        if req.method == "GET":
            return JSONResponse({"devices": devices.list()})
        b = await req.json()
        base = str(req.base_url).rstrip("/")
        try:
            out = devices.pair(b.get("name", ""), platform=b.get("platform", "android"), owner=b.get("owner"),
                               server_url=b.get("server_url") or base, fallback_url=b.get("fallback_url", ""))
        except ValueError as e:
            return JSONResponse({"error": str(e)}, 400)
        return JSONResponse(out, 201)

    async def revoke(req: Request):
        ok = devices.revoke(req.path_params["did"])
        return JSONResponse({"revoked": ok}, 200 if ok else 404)

    async def lend(req: Request):
        if req.method == "POST":
            b = await req.json()
            cur = link_policy()
            cur.update({k: b[k] for k in ("lend", "models") if k in b})
            _policy_file().write_text(json.dumps(cur, indent=1), "utf-8")
        return JSONResponse(link_policy())

    # ---------- linked devices ----------
    def device_of(req: Request):
        return devices.authenticate(req.headers.get("authorization", "").removeprefix("Bearer ").strip())

    def denied():
        return _err(401, "Link this device first: pair it in HES > Connect and use its token.", "authentication_error")

    def lent_ids(pol):
        return [DEFAULT_ID] + pol["models"]

    async def info(req: Request):
        if not device_of(req):
            return denied()
        pol = link_policy()
        return JSONResponse({"link": 1, "api": "openai", "api_path": API_PATH, "lend": pol["lend"], "models": lent_ids(pol)})

    async def models(req: Request):
        if not device_of(req):
            return denied()
        return JSONResponse({"object": "list", "data": [{"id": m, "object": "model", "owned_by": "assimilis"}
                                                         for m in lent_ids(link_policy())]})

    async def chat(req: Request):
        dev = device_of(req)
        if not dev:
            return denied()
        pol = link_policy()
        if not pol["lend"]:
            return _err(403, "This Assimilis is not lending its models. The owner can switch lending on.", "permission_error")
        raw = await req.body()
        if not raw or len(raw) > MAX_BODY:
            return _err(413 if raw else 400, "Send a JSON body under 512 KB.", "invalid_request_error")
        try:
            body = json.loads(raw)
            msgs = body.get("messages")
            assert isinstance(msgs, list) and msgs
        except (ValueError, AssertionError, AttributeError):
            return _err(400, "messages must be a non-empty list", "invalid_request_error")
        want = str(body.get("model") or "").strip()
        if want not in ("", DEFAULT_ID, "default") and want not in pol["models"]:
            return _err(404, f"The model {want!r} is not lent. Ask for one of: {', '.join(lent_ids(pol))}.", "model_not_found")
        request = {"model": "auto" if want in ("", DEFAULT_ID, "default") else want,
                   "messages": [{"role": m.get("role", "user"), "content": m.get("content") or ""} for m in msgs[-200:]]}
        for k in ("temperature", "max_tokens", "top_p"):
            if k in body:
                request[k] = body[k]
        if not _BUSY.acquire(timeout=30):
            return _err(429, "This Assimilis is busy; try again shortly.", "rate_limit_error")
        try:
            resp, meta = await state.router.complete(request, Policy(requester=dev["owner"], task="link"))
        except AllProvidersFailed:
            return _err(502, "The models on this Assimilis did not answer.", "server_error")
        finally:
            _BUSY.release()
        resp["model"] = want or DEFAULT_ID
        if body.get("stream") is True:
            return StreamingResponse(sse_chunks(resp), media_type="text/event-stream", headers={"cache-control": "no-store"})
        return JSONResponse(resp | {"assimilis": {"provider": meta["provider"], "device": dev["id"]}})

    return [
        Route("/api/hes/devices", list_or_pair, methods=["GET", "POST"]),
        Route("/api/hes/devices/{did}", revoke, methods=["DELETE"]),
        Route("/api/hes/link", lend, methods=["GET", "POST"]),
        Route("/assimilis-api/v1/link/info", info),
        Route(API_PATH + "/models", models),
        Route(API_PATH + "/chat/completions", chat, methods=["POST"]),
    ]
