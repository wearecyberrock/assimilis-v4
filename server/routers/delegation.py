"""Run Hermes: POST /api/hermes/run -> server-sent events (thinking, tool, token, done). The Core's chat uses this."""
from __future__ import annotations

import asyncio
import json
import queue
import threading

from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

from core.brain_pool.pool import Policy


def routes(state) -> list[Route]:
    async def run(req: Request):
        b = await req.json()
        prompt = str(b.get("prompt", "")).strip()
        if not prompt:
            return JSONResponse({"error": "prompt required"}, 400)
        if b.get("owner") and not state.team.get(b["owner"]):  # a run is always some team member's task
            return JSONResponse({"error": f"unknown member {b['owner']}"}, 400)
        kw = dict(role=b.get("role", "default"), owner=b.get("owner"), toolsets=b.get("toolsets"),
                  session_id=b.get("session_id"), policy=Policy.from_dict(b.get("policy")))
        if not b.get("stream", True):
            res = await state.seam.arun(prompt, **kw)
            return JSONResponse({"ok": res.ok, "text": res.text, "error": res.error, "session_id": res.session_id,
                                 "cost": res.cost, "routes": res.routes}, 200 if res.ok else 502)
        q: queue.Queue = queue.Queue()
        cb = {"stream_delta_callback": lambda t: q.put(("token", {"text": t})) if t else None,
              "reasoning_callback": lambda t: q.put(("reasoning", {"text": t})),
              "tool_start_callback": lambda cid, name, args: q.put(("tool_start", {"id": cid, "name": name, "args": args})),
              "tool_complete_callback": lambda cid, name, args, result: q.put(
                  ("tool_done", {"id": cid, "name": name, "result": str(result)[:500]}))}

        def work():
            res = state.seam.run(prompt, callbacks=cb, **kw)
            q.put(("done", {"ok": res.ok, "text": res.text, "error": res.error, "session_id": res.session_id,
                            "cost": res.cost, "routes": [r.get("account") for r in res.routes]}))

        threading.Thread(target=work, daemon=True).start()

        async def events():
            while True:
                try:
                    ev, data = await asyncio.to_thread(q.get, True, 0.5)
                except queue.Empty:
                    yield ": keepalive\n\n"
                    continue
                yield f"event: {ev}\ndata: {json.dumps(data, default=str)}\n\n"
                if ev == "done":
                    return

        return StreamingResponse(events(), media_type="text/event-stream", headers={"cache-control": "no-cache"})

    return [Route("/api/hermes/run", run, methods=["POST"])]
