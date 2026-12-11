"""Shared Assimilis MCP tool registry and JSON-RPC 2.0 dispatcher.

Used by `mcp/server.py` (stdio), `server/routers/mcp.py` (HTTP POST /mcp), `cli.py`, and Forge.
Lives under `core/` so `mcp/` stays a plain script folder with NO `__init__.py` (never shadows PyPI `mcp`).
"""
from __future__ import annotations

import asyncio
import base64
import inspect
import json
from dataclasses import dataclass
from typing import Any, Awaitable, Callable

from core.brain_pool.pool import Policy
from core.canvas import KINDS as CANVAS_KINDS
from core.hands.desktop import ACTIONS as DESKTOP_ACTIONS, desktop_act

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {"name": "assimilis", "version": "4.0.0"}
BROWSER_ACTIONS = ["start", "stop", "info", "shot", "goto", "click", "type", "key", "scroll", "back", "text", "links"]
Handler = Callable[[dict[str, Any]], Any | Awaitable[Any]]

_T = {"s": {"type": "string"}, "i": {"type": "integer"}, "n": {"type": "number"}, "b": {"type": "boolean"},
      "o": {"type": "object"}, "a": {"type": "array"}, "as": {"type": "array", "items": {"type": "string"}}}
_CANVAS_COMMON = {"title": "s", "owner": "s", "x": "n", "y": "n", "obj_id": "s", "provenance": "as"}


@dataclass
class ToolDef:
    name: str
    description: str
    input_schema: dict[str, Any]
    handler: Handler
    source: str = "builtin"

    def wire(self) -> dict[str, Any]:
        return {"name": self.name, "description": self.description, "inputSchema": self.input_schema}


def _schema(props: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    built = {k: (_T[v] if isinstance(v, str) else v) for k, v in props.items()}
    s: dict[str, Any] = {"type": "object", "properties": built}
    if required:
        s["required"] = required
    return s


def _normalize_grid_items(raw: list[Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for idx, item in enumerate(raw, start=1):
        if isinstance(item, dict):
            row = dict(item)
            row.setdefault("id", f"v{idx}")
            row.setdefault("content", str(row.get("text", "")))
            out.append(row)
        else:
            out.append({"id": f"v{idx}", "content": str(item)})
    return out


class ToolRegistry:
    """Registry of built-in and dynamically hot-mounted MCP tools bound to a `State`."""

    def __init__(self, state):
        self.state = state
        self._tools: dict[str, ToolDef] = {}
        self._register_builtins()

    def register(self, name: str, description: str, input_schema: dict[str, Any],
                 handler: Handler, *, source: str = "builtin") -> ToolDef:
        td = ToolDef(name=name, description=description, input_schema=input_schema, handler=handler, source=source)
        self._tools[name] = td
        return td

    def unregister(self, name: str) -> bool:
        return self._tools.pop(name, None) is not None

    def unregister_source(self, source: str) -> int:
        gone = [k for k, v in self._tools.items() if v.source == source]
        for k in gone:
            del self._tools[k]
        return len(gone)

    def get(self, name: str) -> ToolDef | None:
        return self._tools.get(name)

    def list_tools(self) -> list[dict[str, Any]]:
        return [t.wire() for t in self._tools.values()]

    def names(self) -> list[str]:
        return list(self._tools.keys())

    async def call(self, name: str, arguments: dict[str, Any] | None = None) -> Any:
        td = self._tools.get(name)
        if td is None:
            raise LookupError(f"Unknown tool: {name}")
        res = td.handler(arguments or {})
        return await res if inspect.isawaitable(res) else res

    def _register_builtins(self) -> None:
        st, reg = self.state, self.register
        pos = lambda a: dict(owner=a.get("owner"), x=float(a.get("x", 0)), y=float(a.get("y", 0)),
                             provenance=a.get("provenance"), obj_id=a.get("obj_id"))

        # ---- Canvas ----
        reg("canvas_create_object", "Create an object on the Assimilis World canvas.",
            _schema({"kind": {"type": "string", "enum": list(CANVAS_KINDS)}, "props": "o", **_CANVAS_COMMON}, ["kind"]),
            lambda a: st.canvas.add(a["kind"], title=a.get("title"), props=a.get("props"), **pos(a)))

        def _create_grid(a: dict[str, Any]) -> dict[str, Any]:
            items = _normalize_grid_items(list(a.get("items") or []))
            props = {"items": items, "columns": int(a.get("columns", 0)), "role": a.get("role", "default")}
            obj = st.canvas.add("grid", title=a.get("title") or "Variation Grid", props=props, **pos(a))
            return {**obj, "count": len(items)}

        reg("canvas_create_grid", "Create a Variation Grid canvas object (supports 100+ items).",
            _schema({"items": "a", "columns": "i", "role": "s", **_CANVAS_COMMON}, ["items"]), _create_grid)

        def _show_html(a: dict[str, Any]) -> dict[str, Any]:
            html, oid = str(a["html"]), a.get("obj_id")
            if oid and st.canvas.get(oid):
                upd: dict[str, Any] = {"props": {"html": html}}
                if "title" in a:
                    upd["title"] = a["title"]
                return st.canvas.update(oid, **upd)
            return st.canvas.add("custom", title=a.get("title") or "Custom Object", props={"html": html}, **pos(a))

        reg("canvas_show_custom_html", "Render sandboxed custom HTML as a Custom Object on the World canvas.",
            _schema({"html": "s", **_CANVAS_COMMON}, ["html"]), _show_html)

        def _show_browser(a: dict[str, Any]) -> dict[str, Any]:
            url = str(a.get("url") or "https://example.com")
            props = {"url": url, "session": a.get("session", "default"), "fps": float(a.get("fps", 1))}
            obj = st.canvas.add("browser", title=a.get("title") or "Live Browser", props=props, **pos(a))
            return {**obj, "nav": st.browser.act("goto", url=url)} if a.get("navigate") else obj

        reg("canvas_show_browser", "Show a Live Browser card on the World canvas.",
            _schema({"url": "s", "session": "s", "fps": "n", "navigate": "b", **_CANVAS_COMMON}), _show_browser)

        def _show_hologram(a: dict[str, Any]) -> dict[str, Any]:
            spec = a.get("spec")
            props = {"model": a.get("model") or ("spec" if spec else "human"), "spec": spec,
                     "color": a.get("color", "cyan"), "spin": bool(a.get("spin", True)),
                     "explode": float(a.get("explode", 0)), "trueColor": bool(a.get("trueColor", False)),
                     "labels": bool(a.get("labels", True))}
            return st.canvas.add("hologram", title=a.get("title") or "Hologram", props=props, **pos(a))

        reg("canvas_show_hologram", "Show a 3D Hologram object on the World canvas.",
            _schema({"model": "s", "spec": "o", "color": "s", "spin": "b", "explode": "n", "trueColor": "b", "labels": "b", **_CANVAS_COMMON}),
            _show_hologram)

        def _update_obj(a: dict[str, Any]) -> dict[str, Any]:
            oid = a.get("id") or a.get("obj_id")
            if not oid or not st.canvas.get(oid):
                raise KeyError(f"canvas object not found: {oid}")
            return st.canvas.update(oid, **{k: a[k] for k in ("title", "x", "y", "w", "h", "props", "provenance") if k in a})

        reg("canvas_update_object", "Update position, size, title, props, or provenance of a canvas object.",
            _schema({"id": "s", "title": "s", "x": "n", "y": "n", "w": "n", "h": "n", "props": "o", "provenance": "as"}, ["id"]),
            _update_obj)

        def _list_objs(a: dict[str, Any]) -> dict[str, Any]:
            objs = st.canvas.objects(owner=a.get("owner"))
            if a.get("kind"):
                objs = [o for o in objs if o["kind"] == a["kind"]]
            return {"objects": objs, "count": len(objs), "view": st.canvas.doc["view"]}

        reg("canvas_list_objects", "List objects on the World canvas (optionally filtered by owner or kind).",
            _schema({"owner": "s", "kind": "s"}), _list_objs)

        def _link_prov(a: dict[str, Any]) -> dict[str, Any]:
            oid = a.get("id") or a.get("obj_id")
            obj = st.canvas.get(oid) if oid else None
            if not obj:
                raise KeyError(f"canvas object not found: {oid}")
            srcs = a.get("sources") if isinstance(a.get("sources"), list) else ([a["source"]] if a.get("source") else [])
            if not srcs:
                raise ValueError("sources (list of object ids) is required")
            merged = list(dict.fromkeys(list(obj.get("provenance") or []) + [str(s) for s in srcs]))
            return st.canvas.update(oid, provenance=merged)

        reg("canvas_link_provenance", "Link source object IDs as faint provenance lines into a target canvas object.",
            _schema({"id": "s", "sources": "as", "source": "s"}, ["id"]), _link_prov)

        # ---- Hermes / Jobs / Evolution ----
        async def _hermes_run(a: dict[str, Any]) -> dict[str, Any]:
            prompt = str(a.get("prompt", "")).strip()
            if not prompt:
                raise ValueError("prompt is required")
            res = await st.seam.arun(
                prompt, role=a.get("role", "default"), owner=a.get("owner"), toolsets=a.get("toolsets"),
                model=a.get("model", "auto"), session_id=a.get("session_id"), policy=Policy.from_dict(a.get("policy")),
                cwd=a.get("cwd"), max_iterations=int(a.get("max_iterations", 30)))
            return {"ok": res.ok, "text": res.text, "error": res.error, "role": res.role,
                    "session_id": res.session_id, "owner": res.owner, "cost": res.cost, "routes": res.routes}

        reg("hermes_run", "Run a turn through the Assimilis Hermes engine with role, memory, and Brain Pool routing.",
            _schema({"prompt": "s", "role": "s", "owner": "s", "toolsets": "as", "model": "s", "session_id": "s",
                     "policy": "o", "cwd": "s", "max_iterations": "i"}, ["prompt"]), _hermes_run)

        def _job_start(a: dict[str, Any]) -> dict[str, Any]:
            goal = str(a.get("goal", "")).strip()
            if not goal:
                raise ValueError("goal is required")
            role = a.get("role") or "default"
            return {"id": st.jobs.start(role, goal, owner=a.get("owner"), budget=a.get("budget")), "role": role, "goal": goal}

        reg("job_start", "Start a background ICM job for a role and goal.",
            _schema({"goal": "s", "role": "s", "owner": "s", "budget": "o"}, ["goal"]), _job_start)

        reg("memory_recall", "Recall relevant facts from Assimilis's vault memory.",
            _schema({"query": "s", "k": "i", "requester": "s"}, ["query"]),
            lambda a: (lambda r: {"results": r, "count": len(r)})(st.vault.recall(str(a.get("query", "")), int(a.get("k", 5)), a.get("requester"))))

        def _mem_remember(a: dict[str, Any]) -> dict[str, Any]:
            text = str(a.get("text", "")).strip()
            if not text:
                raise ValueError("text is required")
            return st.vault.remember(text, a.get("owner"), a.get("tags"))

        reg("memory_remember", "Store a fact in Assimilis's vault memory (MEMORY.md).",
            _schema({"text": "s", "owner": "s", "tags": "as"}, ["text"]), _mem_remember)

        def _add_rule(a: dict[str, Any]) -> dict[str, Any]:
            rule = str(a.get("rule", "")).strip()
            if not rule:
                raise ValueError("rule is required")
            return st.vault.add_rule(rule, a.get("owner"), a.get("scope", "global"), a.get("source"))

        reg("opinion_add_rule", "Add a taste or behavioral rule to Assimilis's vault (OPINION.md + rules.jsonl).",
            _schema({"rule": "s", "owner": "s", "scope": "s", "source": "s"}, ["rule"]), _add_rule)

        async def _dream_now(a: dict[str, Any]) -> dict[str, Any]:
            from core.memory.memory_dream import Dreamer
            kw = {"stale_days": int(a["stale_days"])} if "stale_days" in a else {}
            return await asyncio.to_thread(lambda: Dreamer(st.vault, **kw).dream())

        reg("memory_dream_now", "Run a memory-dreaming pass over the vault (merge duplicates, archive stale/contradicted, distil rules).",
            _schema({"stale_days": "i"}), _dream_now)

        # ---- Brain Pool & PC Hands ----
        reg("brain_pool_status", "Inspect configured Brain Pool accounts, tiers, usage, and cooldowns.",
            _schema({}), lambda _: st.router.status())

        async def _brain_complete(a: dict[str, Any]) -> dict[str, Any]:
            msgs = a.get("messages") or ([{"role": "user", "content": str(a["prompt"])}] if a.get("prompt") else None)
            if not msgs:
                raise ValueError("messages or prompt is required")
            payload = {"model": a.get("model", "auto"), "messages": msgs, **{k: a[k] for k in ("temperature", "max_tokens", "tools") if k in a}}
            resp, meta = await st.router.complete(payload, Policy.from_dict(a.get("policy")))
            text = ((resp.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
            return {"text": text, "response": resp, "meta": meta}

        reg("brain_complete", "Run a direct chat completion through the Assimilis Brain Pool router.",
            _schema({"messages": "a", "prompt": "s", "model": "s", "policy": "o", "temperature": "n", "max_tokens": "i"}),
            _brain_complete)

        async def _browser_action(a: dict[str, Any]) -> dict[str, Any]:
            from server.routers.pc import enabled as browser_enabled
            if not browser_enabled():
                raise PermissionError("PC Hands (browser) is switched off")
            act = str(a.get("action", "")).strip()
            if not act:
                raise ValueError("action is required")
            params = {k: v for k, v in a.items() if k not in ("action", "session")}
            if act == "start":
                return await asyncio.to_thread(st.browser.start, bool(params.get("headless", True)))
            if act == "stop":
                return {"ok": await asyncio.to_thread(st.browser.stop)}
            if act == "info":
                running = await asyncio.to_thread(st.browser.running)
                return {"ok": True, "running": running, **((await asyncio.to_thread(st.browser.info)) if running else {})}
            if act == "shot":
                img = await asyncio.to_thread(st.browser.shot, int(params.get("quality", 70)))
                return {"ok": True, "mime": "image/jpeg", "image_b64": base64.b64encode(img).decode()} if img else {"ok": False, "error": "no browser running"}
            return await asyncio.to_thread(st.browser.act, act, **params)

        reg("browser_action", "Control the shared PC Hands browser (start, stop, info, shot, goto, click, type, key, scroll, back, text, links).",
            _schema({"action": {"type": "string", "enum": BROWSER_ACTIONS}, "url": "s", "selector": "s", "x": "n", "y": "n",
                     "text": "s", "key": "s", "dy": "n", "wait": "s", "filter": "s", "limit": "i", "headless": "b", "quality": "i"}, ["action"]),
            _browser_action)

        async def _desktop_action(a: dict[str, Any]) -> dict[str, Any]:
            act = str(a.get("action", "")).strip()
            if not act:
                raise ValueError("action is required")
            return await asyncio.to_thread(desktop_act, act, **{k: v for k, v in a.items() if k != "action"})

        reg("desktop_action", "Perform local desktop PC Hands actions (info, open, clipboard_get, clipboard_set, notify, click, type, key).",
            _schema({"action": {"type": "string", "enum": list(DESKTOP_ACTIONS)}, "target": "s", "text": "s", "title": "s",
                     "x": "i", "y": "i", "key": "s", "button": "i"}, ["action"]), _desktop_action)

        # ---- Forge & External Harnesses ----
        async def _forge_create_mcp(a: dict[str, Any]) -> dict[str, Any]:
            return await asyncio.to_thread(
                st.forge.create_mcp, a.get("id", ""), description=a.get("description", ""),
                tools=a.get("tools"), code=a.get("code"), mount=bool(a.get("mount", True)))

        reg("forge_create_mcp", "Scaffold, validate, register, and hot-mount a new MCP server into ./data/forge/.",
            _schema({"id": "s", "description": "s", "tools": "a", "code": "s", "mount": "b"}, ["id"]),
            _forge_create_mcp)

        reg("forge_list", "List all forged MCP servers, CLIs, custom canvas objects, external harness slots, and hot-mounted tools.",
            _schema({}), lambda _: st.forge.list_all())

        async def _forge_register_harness(a: dict[str, Any]) -> dict[str, Any]:
            return await asyncio.to_thread(
                st.forge.register_harness, a.get("id", ""), name=a.get("name"), path=a.get("path"),
                command=a.get("command"), url=a.get("url"), canvas_kind=a.get("canvas_kind"),
                description=a.get("description"), env=a.get("env"),
                project_canvas=bool(a.get("project_canvas", True)))

        reg("forge_register_harness", "Register or configure an external harness slot (e.g. carmic-v2, assimilis-design), hot-mount its tools, and project onto World.",
            _schema({"id": "s", "name": "s", "path": "s", "command": "as", "url": "s", "canvas_kind": "s",
                     "description": "s", "env": "o", "project_canvas": "b"}, ["id"]),
            _forge_register_harness)

        # ---- Roamies Companion ----
        async def _comp_delegate(a: dict[str, Any]) -> dict[str, Any]:
            return await st.companion.delegate(
                a.get("task") or a.get("message") or "", owner=a.get("owner"), speak=bool(a.get("speak", True)),
                remember=bool(a.get("remember", False)), toolsets=a.get("toolsets"),
                session_id=a.get("session_id"), policy=a.get("policy"))

        reg("companion_delegate", "Delegate a task or message to the Roamies Companion agent (shares Assimilis memory, Brain Pool, and Roamie voice).",
            _schema({"task": "s", "message": "s", "owner": "s", "speak": "b", "remember": "b",
                     "toolsets": "as", "session_id": "s", "policy": "o"}, ["task"]), _comp_delegate)

        def _comp_act(a: dict[str, Any]) -> dict[str, Any]:
            kind = str(a.get("kind") or a.get("action") or "").strip()
            return {"ok": True, "event": st.companion.emit(kind, {k: v for k, v in a.items() if k not in ("kind", "action")})}

        reg("companion_act", "Send a live action to the floating Roamies sidekick (say, think, act, follow, draw, clear_ink, mood, speak, stop).",
            _schema({"kind": "s", "text": "s", "name": "s", "enabled": "b", "mood": "s", "speak": "b", "beats": "a"}, ["kind"]),
            _comp_act)

        reg("companion_float", "Launch the compact Always-on-Top Roamies floating desktop window.",
            _schema({"port": "i"}), lambda a: st.companion.launch_float(a.get("port")))


def _rpc_ok(req_id: Any, result: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def _rpc_err(req_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


async def handle_jsonrpc(msg: Any, registry: ToolRegistry) -> dict[str, Any] | list[dict[str, Any]] | None:
    """Handle one JSON-RPC 2.0 request (or batch) against `registry`. Returns None for notifications."""
    if isinstance(msg, list):
        if not msg:
            return _rpc_err(None, -32600, "Invalid Request: empty batch")
        out = [r for r in [await handle_jsonrpc(item, registry) for item in msg] if r is not None]
        return out or None
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
        return _rpc_err(msg.get("id") if isinstance(msg, dict) else None, -32600, "Invalid Request")

    req_id, is_notif, method, params = msg.get("id"), "id" not in msg, msg["method"], msg.get("params") or {}
    if method == "notifications/initialized" or (is_notif and method.startswith("notifications/")):
        return None
    if method == "initialize":
        proto = params.get("protocolVersion") if isinstance(params, dict) and params.get("protocolVersion") else PROTOCOL_VERSION
        return None if is_notif else _rpc_ok(req_id, {"protocolVersion": proto, "capabilities": {"tools": {"listChanged": True}}, "serverInfo": SERVER_INFO})
    if method == "ping":
        return None if is_notif else _rpc_ok(req_id, {})
    if method == "tools/list":
        return None if is_notif else _rpc_ok(req_id, {"tools": registry.list_tools()})
    if method == "tools/call":
        if not isinstance(params, dict) or not isinstance(params.get("name"), str):
            return None if is_notif else _rpc_err(req_id, -32602, "Invalid params: tool name required")
        name, args = params["name"], params.get("arguments") or {}
        if registry.get(name) is None:
            return None if is_notif else _rpc_err(req_id, -32602, f"Unknown tool: {name}")
        if not isinstance(args, dict):
            return None if is_notif else _rpc_err(req_id, -32602, "Invalid params: arguments must be an object")
        try:
            data = await registry.call(name, args)
            res = {"content": [{"type": "text", "text": json.dumps(data, default=str)}], "structuredContent": data, "isError": False}
        except Exception as e:  # noqa: BLE001
            err = {"error": f"{type(e).__name__}: {e}"}
            res = {"content": [{"type": "text", "text": json.dumps(err)}], "structuredContent": err, "isError": True}
        return None if is_notif else _rpc_ok(req_id, res)
    return None if is_notif else _rpc_err(req_id, -32601, f"Method not found: {method}")
