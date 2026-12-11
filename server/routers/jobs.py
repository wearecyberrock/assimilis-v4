"""Jobs API: /api/jobs/*. A job is one role + one goal + one folder + one live run tree (see core/jobs/runner.py).

POST /api/jobs                      {role, goal, owner?, budget?}   -> {id}
GET  /api/jobs                      every job folder with its status line
GET  /api/jobs/{id}                 status, goal, the run tree, the budget meter
GET  /api/jobs/{id}/events          SSE: the tree each time it changes, until the job ends
POST /api/jobs/{id}/stop            {reason?}
POST /api/jobs/{id}/correct         {step, text, owner?}            -> a rule tied to job+step
GET  /api/jobs/routing              learned routing table (?task=role/stage)
"""
from __future__ import annotations

import asyncio
import json

from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

from core.jobs import workspace

ENDED = ("done", "blocked", "failed")


def routes(state) -> list[Route]:
    async def jobs(req: Request):
        if req.method == "POST":
            b = await req.json()
            if not str(b.get("goal", "")).strip():
                return JSONResponse({"error": "goal required"}, 400)
            try:
                jid = state.jobs.start(b.get("role") or "default", b["goal"], owner=b.get("owner"), budget=b.get("budget"))
            except FileNotFoundError as e:
                return JSONResponse({"error": str(e)}, 404)
            return JSONResponse({"id": jid}, 201)
        return JSONResponse({"jobs": workspace.list_jobs()})

    async def job(req: Request):
        got = state.jobs.get(req.path_params["jid"])
        return JSONResponse(got) if got else JSONResponse({"error": "not found"}, 404)

    async def events(req: Request):
        jid = req.path_params["jid"]
        if state.jobs.get(jid) is None:
            return JSONResponse({"error": "not found"}, 404)

        async def stream():
            last = -1
            for _ in range(7200):  # at most an hour of 0.5s polls
                got = state.jobs.get(jid)
                v = got["tree"]["version"]
                if v != last:
                    last = v
                    yield f"data: {json.dumps(got)}\n\n"
                if got["status"].split(":")[0] in ENDED:
                    yield "event: end\ndata: {}\n\n"
                    return
                if await req.is_disconnected():
                    return
                await asyncio.sleep(0.5)
        return StreamingResponse(stream(), media_type="text/event-stream", headers={"cache-control": "no-cache"})

    async def stop(req: Request):
        b = await req.json() if req.headers.get("content-length") not in (None, "0") else {}
        ok = state.jobs.stop(req.path_params["jid"], b.get("reason") or "stopped by the owner")
        return JSONResponse({"ok": ok}, 200 if ok else 404)

    async def correct(req: Request):
        b = await req.json()
        if not str(b.get("text", "")).strip() or not b.get("step"):
            return JSONResponse({"error": "step and text required"}, 400)
        try:
            return JSONResponse(await asyncio.to_thread(state.jobs.correct, req.path_params["jid"], b["step"], b["text"], b.get("owner")))
        except KeyError:
            return JSONResponse({"error": "not found"}, 404)

    async def routing(req: Request):
        return JSONResponse({"routes": state.learning.table(req.query_params.get("task"))})

    return [
        Route("/api/jobs", jobs, methods=["GET", "POST"]),
        Route("/api/jobs/routing", routing),
        Route("/api/jobs/{jid}", job),
        Route("/api/jobs/{jid}/events", events),
        Route("/api/jobs/{jid}/stop", stop, methods=["POST"]),
        Route("/api/jobs/{jid}/correct", correct, methods=["POST"]),
    ]
