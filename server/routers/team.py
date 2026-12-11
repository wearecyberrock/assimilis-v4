"""Team and spend.

GET/POST /api/team/members            list / add {id, name?, role?}
DELETE   /api/team/members/{mid}      remove (never the owner)
GET      /api/team/ledger?by=member|account|run|provider|task&since=<unix>&member=<id>
                                      token and cost totals from the ledger, grouped; `since` defaults to today
GET      /api/team/runs?limit=20      the latest runs, each with its member, calls, tokens and cost
"""
from __future__ import annotations

import time

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

GROUPS = ("member", "account", "run", "provider", "task", "owner", "model")


def _midnight() -> float:
    t = time.localtime()
    return time.mktime((t.tm_year, t.tm_mon, t.tm_mday, 0, 0, 0, 0, 0, -1))


def routes(state) -> list[Route]:
    async def members(req: Request):
        if req.method == "POST":
            b = await req.json()
            try:
                m = state.team.add(b.get("id", ""), b.get("name", ""), b.get("role", "member"))
            except ValueError as e:
                return JSONResponse({"error": str(e)}, 400)
            return JSONResponse(m, 201)
        accounts = state.pool.list()
        out = [dict(m, accounts=[{"id": a["id"], "provider": a["provider"], "visibility": a["visibility"]}
                                 for a in accounts if a["owner"] == m["id"]]) for m in state.team.list()]
        return JSONResponse({"members": out})

    async def member(req: Request):
        try:
            gone = state.team.remove(req.path_params["mid"])
        except ValueError as e:
            return JSONResponse({"error": str(e)}, 400)
        return JSONResponse({"removed": gone}, 200 if gone else 404)

    async def ledger(req: Request):
        q = req.query_params
        by = q.get("by", "member")
        if by not in GROUPS:
            return JSONResponse({"error": f"by must be one of {', '.join(GROUPS)}"}, 400)
        since = float(q.get("since") or _midnight())
        rows = [r for r in state.ledger.rows(since) if not q.get("member") or r.get("member") == q["member"]]
        groups: dict[str, dict] = {}
        for r in rows:
            g = groups.setdefault(str(r.get(by)), {"calls": 0, "tokens": 0, "cost": 0.0, "saved": 0, "nudges": 0})
            g["calls"] += 1
            g["saved"] += r.get("saved", 0)  # TPU: prompt tokens trimmed before the call
            g["nudges"] += 1 if r.get("nudged") else 0
            g["tokens"] += r["tokens_in"] + r["tokens_out"]
            g["cost"] = round(g["cost"] + r["cost"], 6)
        return JSONResponse({"since": since, "by": by, "calls": len(rows), "tokens": sum(g["tokens"] for g in groups.values()),
                             "cost": round(sum(g["cost"] for g in groups.values()), 6),
                             "saved": sum(g["saved"] for g in groups.values()), "groups": groups})

    async def runs(req: Request):
        limit = max(1, min(200, int(req.query_params.get("limit", 20))))
        by_run: dict[str, dict] = {}
        for r in state.ledger.rows(time.time() - 7 * 86400):
            if not r.get("run"):
                continue
            x = by_run.setdefault(r["run"], {"run": r["run"], "member": r.get("member"), "task": r.get("task"), "start": r["ts"],
                                             "end": r["ts"], "calls": 0, "tokens": 0, "cost": 0.0, "accounts": []})
            x["end"] = r["ts"]; x["calls"] += 1; x["tokens"] += r["tokens_in"] + r["tokens_out"]
            x["cost"] = round(x["cost"] + r["cost"], 6)
            if r.get("account") not in x["accounts"]:
                x["accounts"].append(r.get("account"))
        latest = sorted(by_run.values(), key=lambda x: -x["end"])[:limit]
        return JSONResponse({"runs": latest})

    return [Route("/api/team/members", members, methods=["GET", "POST"]),
            Route("/api/team/members/{mid}", member, methods=["DELETE"]),
            Route("/api/team/ledger", ledger), Route("/api/team/runs", runs)]
