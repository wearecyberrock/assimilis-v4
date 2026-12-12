"""The tools Assimilis offers other programs (Claude Code, Codex, Antigravity, Hermes elsewhere, scripts). One table,
served over MCP stdio (mcp/server.py), MCP over HTTP (POST /mcp on the server) and the command line (cli.py).

Each tool calls the Assimilis API through `call(method, path, body)`, so every rule the API enforces (accounts,
sharing, budgets, the browser flag) applies here too. Tool results are the API's JSON."""
from __future__ import annotations

from typing import Any, Callable

Call = Callable[[str, str, Any], Any]
S = lambda **props: {"type": "object", "properties": props, "required": [k for k, v in props.items() if v.pop("req", False)]}  # noqa: E731
STR, INT, OBJ, ARR = {"type": "string"}, {"type": "integer"}, {"type": "object"}, {"type": "array"}


def req(t: dict, desc: str = "") -> dict:
    return {**t, "req": True, **({"description": desc} if desc else {})}


def opt(t: dict, desc: str = "") -> dict:
    return {**t, **({"description": desc} if desc else {})}


def _grid(call: Call, a: dict) -> Any:
    items = a.get("items") or [f"{a.get('prefix', 'Item')} {i + 1}" for i in range(int(a.get("count") or 0))]
    cells = [{"id": f"v{i + 1}", "content": str(x), "status": ""} for i, x in enumerate(items)]
    return call("POST", "/api/world/canvas/objects", {"kind": "grid", "title": a.get("title") or "Variations",
                                                       "x": a.get("x", 0), "y": a.get("y", 0), "props": {"items": cells}})


TOOLS: list[dict] = [
    # canvas
    {"name": "canvas_list", "description": "List the objects on the World canvas.", "schema": S(),
     "run": lambda c, a: c("GET", "/api/world/canvas", None)},
    {"name": "canvas_create_object", "description": "Add an object to the canvas (note, grid, browser, role, runtree, ledger, hologram, custom, external).",
     "schema": S(kind=req(STR), title=opt(STR), x=opt(INT), y=opt(INT), props=opt(OBJ)),
     "run": lambda c, a: c("POST", "/api/world/canvas/objects", a)},
    {"name": "canvas_create_grid", "description": "Add a variation grid: give `items` (strings) or `count` placeholders. Smooth with 100+ items.",
     "schema": S(title=opt(STR), items=opt(ARR, "list of strings"), count=opt(INT), prefix=opt(STR), x=opt(INT), y=opt(INT)),
     "run": _grid},
    {"name": "canvas_update_object", "description": "Change an object's title, position, size or props.",
     "schema": S(id=req(STR), changes=req(OBJ)), "run": lambda c, a: c("POST", f"/api/world/canvas/objects/{a['id']}", a["changes"])},
    {"name": "canvas_delete_object", "description": "Remove an object from the canvas.", "schema": S(id=req(STR)),
     "run": lambda c, a: c("DELETE", f"/api/world/canvas/objects/{a['id']}", None)},
    # agent
    {"name": "hermes_run", "description": "Run Assimilis (Hermes on the Brain Pool) on a prompt and return its answer.",
     "schema": S(prompt=req(STR), role=opt(STR), owner=opt(STR, "team member the task is for")),
     "run": lambda c, a: c("POST", "/api/hermes/run", {**a, "stream": False})},
    {"name": "hermes_delegate", "description": "Start a checked job in a role's workspace (stages, reviewer on another provider, budget). Returns the job id; read it with job_status.",
     "schema": S(goal=req(STR), role=opt(STR), owner=opt(STR), budget=opt(OBJ)), "run": lambda c, a: c("POST", "/api/jobs", a)},
    {"name": "job_status", "description": "A job's run tree: stages, accounts, tokens, cost, verdicts.", "schema": S(id=req(STR)),
     "run": lambda c, a: c("GET", f"/api/jobs/{a['id']}", None)},
    # memory
    {"name": "memory_recall", "description": "The most relevant facts from Assimilis's memory for a query.",
     "schema": S(query=req(STR), k=opt(INT)), "run": lambda c, a: c("GET", f"/api/memory/recall?q={_q(a['query'])}&k={int(a.get('k') or 5)}", None)},
    {"name": "memory_remember", "description": "Save a fact to Assimilis's memory.", "schema": S(text=req(STR), owner=opt(STR), tags=opt(ARR)),
     "run": lambda c, a: c("POST", "/api/memory/facts", a)},
    {"name": "opinion_add_rule", "description": "Add a rule (taste or correction) every run in that scope follows.",
     "schema": S(rule=req(STR), scope=opt(STR, "global or a role name"), owner=opt(STR)), "run": lambda c, a: c("POST", "/api/memory/rules", a)},
    {"name": "memory_dream_now", "description": "Tidy memory now: merge duplicates, archive stale or contradicted facts, merge rules.",
     "schema": S(), "run": lambda c, a: c("POST", "/api/memory/dream", {})},
    # models
    {"name": "brain_pool_status", "description": "Accounts in the Brain Pool, their health, cooldowns and usage.", "schema": S(),
     "run": lambda c, a: c("GET", "/api/brain/status", None)},
    {"name": "brain_complete", "description": "One chat completion through the Brain Pool router (failover, sharing rules, ledger).",
     "schema": S(messages=req(ARR), model=opt(STR), policy=opt(OBJ)),
     "run": lambda c, a: c("POST", "/api/brain/complete", {"model": a.get("model") or "auto", **a})},
    {"name": "spend", "description": "Today's tokens, cost and TPU savings grouped by member, account, run or provider.",
     "schema": S(by=opt(STR)), "run": lambda c, a: c("GET", f"/api/team/ledger?by={_q(a.get('by') or 'member')}", None)},
    # hands
    {"name": "browser_action", "description": "Drive Assimilis's browser: goto(url), click(selector or x,y), type(text), key, scroll, back, text, links. Start it with action=start.",
     "schema": S(action=req(STR), url=opt(STR), selector=opt(STR), text=opt(STR), key=opt(STR), x=opt({"type": "number"}), y=opt({"type": "number"})),
     "run": lambda c, a: c("POST", "/api/pc/browser/start", {}) if a.get("action") == "start" else c("POST", "/api/pc/browser/action", a)},
]
BY_NAME = {t["name"]: t for t in TOOLS}


def _q(s: str) -> str:
    from urllib.parse import quote
    return quote(str(s))


def describe() -> list[dict]:
    return [{"name": t["name"], "description": t["description"], "inputSchema": t["schema"]} for t in TOOLS]


def run(call: Call, name: str, args: dict | None) -> Any:
    if name not in BY_NAME:
        raise KeyError(f"unknown tool {name}")
    return BY_NAME[name]["run"](call, dict(args or {}))
