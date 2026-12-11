"""World API: the Core's graph + readouts, promises, the canvas, roles and the teaching loop. /api/world/*"""
from __future__ import annotations

import asyncio
import time

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from core import paths, telemetry
from core.roles import list_roles, load_role
from core.teaching import ACTIONS


def build_graph(state) -> dict:
    """Every ring of the Core from real data. Nothing here is decorative."""
    rings: dict[str, list] = {k: [] for k in ("promises", "brains", "agents", "memory", "skills", "tools", "records",
                                              "canvas", "server", "external")}
    for a in state.pool.list():
        rings["brains"].append({"id": f"acct:{a['id']}", "label": a["label"], "sub": a["provider"],
                                "info": f"{a['kind']} · {a['tier']} · owner {a['owner']}",
                                "state": "cooling" if a["cooling"] else ("" if a["enabled"] else "off"),
                                "busy": False})
    for r in list_roles():
        rings["agents"].append({"id": f"role:{r}", "label": r, "sub": "Role folder", "info": load_role(r)["role"][:120]})
    for w in ("agy", "codex", "claude_code"):
        rings["agents"].append({"id": f"worker:{w}", "label": w, "sub": "CLI worker", "info": "delegated whole jobs"})
    for fname in ("MEMORY.md", "OPINION.md", "rules.jsonl", "IMPROVEMENTS.md"):
        rings["memory"].append({"id": f"vault:{fname}", "label": fname, "sub": "Vault", "store": "vault"})
    for o in state.canvas.objects():
        ring = "external" if o["kind"] == "external" else "canvas"
        rings[ring].append({"id": f"obj:{o['id']}", "label": o["title"], "sub": o["kind"], "info": f"owner {o['owner']}"})
    for p in state.promises.list():
        if not p["done"]:
            rings["promises"].append({"id": f"promise:{p['id']}", "label": p["text"], "due": p["due"],
                                      "info": "Due " + time.strftime("%a %H:%M", time.localtime(p["due"])) if p["due"] else "No time set",
                                      "sub": "Promises"})
    for name in ("brain pool", "hermes engine", "vault", "canvas"):
        rings["server"].append({"id": f"sys:{name}", "label": name, "sub": "System"})
    facts = state.vault.facts()
    return {"rings": rings, "memories": [{"store": "vault", "label": "Vault", "count": len(facts)}], "links": []}


def routes(state) -> list[Route]:
    async def graph(_):
        return JSONResponse(await asyncio.to_thread(build_graph, state))

    async def main(_):
        today = state.ledger.today()
        return JSONResponse({"health": telemetry.health(),
                             "money": {"today": {"cost": today["cost"], "tokens": today["tokens"], "calls": today["calls"]}},
                             "deck": [], "memory": {"facts": len(state.vault.facts())}, "owner": paths.default_owner()})

    async def promises(req: Request):
        if req.method == "POST":
            b = await req.json()
            if not str(b.get("text", "")).strip():
                return JSONResponse({"error": "text required"}, 400)
            return JSONResponse(state.promises.add(b["text"], b.get("due"), b.get("owner")), 201)
        return JSONResponse({"promises": state.promises.list()})

    async def promise_done(req: Request):
        return JSONResponse({"ok": state.promises.complete(req.path_params["pid"])})

    async def canvas(_):
        return JSONResponse({"objects": state.canvas.objects(), "view": state.canvas.doc["view"], "name": state.canvas.doc["name"]})

    async def add_object(req: Request):
        b = await req.json()
        try:
            return JSONResponse(state.canvas.add(b["kind"], owner=b.get("owner"), title=b.get("title"), x=b.get("x", 0),
                                                 y=b.get("y", 0), props=b.get("props"), provenance=b.get("provenance")), 201)
        except (KeyError, ValueError) as e:
            return JSONResponse({"error": str(e)}, 400)

    async def obj(req: Request):
        oid = req.path_params["oid"]
        if not state.canvas.get(oid):
            return JSONResponse({"error": "not found"}, 404)
        if req.method == "DELETE":
            return JSONResponse({"ok": state.canvas.remove(oid)})
        if req.method == "POST":
            return JSONResponse(state.canvas.update(oid, **await req.json()))
        return JSONResponse(state.canvas.get(oid))

    async def view(req: Request):
        b = await req.json()
        state.canvas.set_view(float(b.get("x", 0)), float(b.get("y", 0)), float(b.get("zoom", 1)))
        return JSONResponse({"ok": True})

    async def teach(req: Request):
        b = await req.json()
        try:
            res = await asyncio.to_thread(state.teacher.act, req.path_params["oid"], b.get("action", ""),
                                          owner=b.get("owner") or paths.default_owner(), text=b.get("text", ""),
                                          pin=b.get("pin"), scope=b.get("scope"))
        except KeyError:
            return JSONResponse({"error": "object not found"}, 404)
        except ValueError as e:
            return JSONResponse({"error": str(e), "actions": ACTIONS}, 400)
        except RuntimeError as e:
            return JSONResponse({"error": str(e)}, 503)
        return JSONResponse(res)

    async def roles(req: Request):
        name = req.path_params.get("name")
        if name:
            try:
                return JSONResponse(load_role(name))
            except FileNotFoundError:
                return JSONResponse({"error": "role not found"}, 404)
        return JSONResponse({"roles": list_roles()})

    async def holo_specs(req: Request):
        """Add-on holograms: data/addons/<id>/spec.json (SDF JSON specs). Saved from the viewer or built by Forge."""
        import json as _json
        import re as _re
        base = paths.sub("addons")
        if req.method == "POST":
            b = await req.json()
            hid = str(b.get("id", ""))
            if not _re.fullmatch(r"[a-z0-9][a-z0-9-]{0,40}", hid) or not isinstance(b.get("spec"), dict):
                return JSONResponse({"error": "id (a-z0-9-) and a spec object are required"}, 400)
            (base / hid).mkdir(exist_ok=True)
            (base / hid / "spec.json").write_text(_json.dumps(b["spec"]), "utf-8")
            return JSONResponse({"ok": True, "id": hid}, 201)
        out = []
        for f in sorted(base.glob("*/spec.json")):
            try:
                out.append({"id": f.parent.name, "spec": _json.loads(f.read_text("utf-8"))})
            except ValueError:
                continue
        return JSONResponse({"specs": out})

    return [Route("/api/world/holo/specs", holo_specs, methods=["GET", "POST"]), Route("/api/world/graph", graph), Route("/api/world/main", main),
            Route("/api/world/promises", promises, methods=["GET", "POST"]),
            Route("/api/world/promises/{pid}/done", promise_done, methods=["POST"]),
            Route("/api/world/canvas", canvas), Route("/api/world/canvas/objects", add_object, methods=["POST"]),
            Route("/api/world/canvas/objects/{oid}", obj, methods=["GET", "POST", "DELETE"]),
            Route("/api/world/canvas/view", view, methods=["POST"]),
            Route("/api/world/teach/{oid}", teach, methods=["POST"]),
            Route("/api/world/roles", roles), Route("/api/world/roles/{name}", roles)]
