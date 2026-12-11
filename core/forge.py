"""Tool / MCP Forge & External Harness Slots.

Scaffolds, validates, registers, and hot-mounts MCP servers, CLIs, vertical harnesses, and
Custom Canvas Objects under `./data/forge/` without restarting Assimilis. Pre-wires clean
plug-in slots for `carmic-v2` and `assimilis-design`.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

from core import paths

ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,48}$")
MAX_HTML_BYTES = 256 * 1024

DEFAULT_HARNESS_SLOTS: dict[str, dict[str, Any]] = {
    "carmic-v2": {
        "id": "carmic-v2", "name": "Carmic V2", "builtin_slot": True, "enabled": False,
        "description": "Carmic V2 creative/video harness (stdio MCP + Reference Packs + Variation Grids).",
        "path": "", "command": [], "url": "http://127.0.0.1:4173", "canvas_kind": "external",
        "default_entrypoints": ["mcp/server.mjs", "mcp/server.py"], "env": {}, "tools": [], "canvas_id": None,
    },
    "assimilis-design": {
        "id": "assimilis-design", "name": "Assimilis Design", "builtin_slot": True, "enabled": False,
        "description": "Assimilis Design studio harness (stdio MCP + live Variation Grids on Assimilis World).",
        "path": "", "command": [], "url": "http://127.0.0.1:4180", "canvas_kind": "grid",
        "default_entrypoints": ["mcp/server.py", "mcp/server.mjs"], "env": {}, "tools": [], "canvas_id": None,
    },
}


def _valid_id(val: str) -> str:
    s = str(val or "").strip()
    if not ID_RE.fullmatch(s):
        raise ValueError(f"invalid forge id '{val}' (use lowercase a-z, 0-9, -, _)")
    return s


def _stdio_rpc(command: list[str], requests: list[dict[str, Any]], *, cwd: str | None = None,
               env: dict[str, str] | None = None, timeout: float = 15.0) -> list[dict[str, Any]]:
    payload = "\n".join(json.dumps(r) for r in requests) + "\n"
    p = subprocess.run(command, input=payload, text=True, capture_output=True,
                       cwd=cwd, env={**os.environ, **(env or {})}, timeout=timeout, check=False)
    resps: list[dict[str, Any]] = []
    for line in p.stdout.splitlines():
        if line.strip():
            try:
                resps.append(json.loads(line))
            except ValueError:
                continue
    if not resps and p.returncode != 0:
        raise RuntimeError(f"MCP command failed (rc={p.returncode}): {p.stderr.strip()[:300]}")
    return resps


def probe_mcp_command(command: list[str], *, cwd: str | None = None,
                      env: dict[str, str] | None = None) -> list[dict[str, Any]]:
    """Validate a stdio MCP server via `initialize` + `tools/list` and return discovered tool schemas."""
    reqs = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize",
         "params": {"protocolVersion": "2024-11-05", "clientInfo": {"name": "assimilis-forge"}}},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
    ]
    by_id = {r.get("id"): r for r in _stdio_rpc(command, reqs, cwd=cwd, env=env) if isinstance(r, dict)}
    if 1 not in by_id or "error" in by_id[1]:
        raise RuntimeError(f"MCP initialize failed: {by_id.get(1)}")
    if 2 not in by_id or "error" in by_id[2]:
        raise RuntimeError(f"MCP tools/list failed: {by_id.get(2)}")
    tools = (by_id[2].get("result") or {}).get("tools")
    if not isinstance(tools, list):
        raise RuntimeError("MCP tools/list did not return a tools list")
    return tools


def call_mcp_command(command: list[str], tool_name: str, arguments: dict[str, Any], *,
                     cwd: str | None = None, env: dict[str, str] | None = None) -> Any:
    """Invoke a single tool on an external or forged stdio MCP server."""
    reqs = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize",
         "params": {"protocolVersion": "2024-11-05", "clientInfo": {"name": "assimilis-forge"}}},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": tool_name, "arguments": arguments}},
    ]
    by_id = {r.get("id"): r for r in _stdio_rpc(command, reqs, cwd=cwd, env=env, timeout=60.0) if isinstance(r, dict)}
    resp = by_id.get(2)
    if not resp:
        raise RuntimeError(f"No response for tool '{tool_name}'")
    if "error" in resp:
        raise RuntimeError(resp["error"].get("message", str(resp["error"])))
    result = resp.get("result") or {}
    if result.get("isError"):
        raise RuntimeError(str(result.get("structuredContent") or result.get("content")))
    if result.get("structuredContent") is not None:
        return result["structuredContent"]
    content = result.get("content") or []
    if content and isinstance(content[0], dict) and "text" in content[0]:
        try:
            return json.loads(content[0]["text"])
        except ValueError:
            return {"text": content[0]["text"]}
    return result


def _render_mcp_server(server_id: str, tools: list[dict[str, Any]]) -> str:
    specs, bodies = [], []
    for t in tools:
        tname = _valid_id(t["name"])
        specs.append({"name": tname, "description": str(t.get("description") or f"Forged tool {tname}"),
                      "inputSchema": t.get("inputSchema") or {"type": "object", "properties": {"input": {"type": "string"}}}})
        body = str(t.get("body") or "return {'ok': True, 'tool': name, 'args': args}").rstrip()
        bodies.append(f"def _tool_{tname.replace('-', '_')}(name, args):\n" + "\n".join("    " + ln for ln in body.splitlines()) + "\n")
    dispatch = ", ".join(f"{t['name']!r}: _tool_{t['name'].replace('-', '_')}" for t in specs)
    return (
        f"#!/usr/bin/env python3\nimport json, sys\n\nTOOLS = {json.dumps(specs, indent=2)}\n\n"
        + "\n".join(bodies) + f"\nHANDLERS = {{{dispatch}}}\n\n"
        "def handle(msg):\n"
        "    if not isinstance(msg, dict) or 'id' not in msg: return None\n"
        "    mid, method, params = msg.get('id'), msg.get('method', ''), msg.get('params') or {}\n"
        f"    if method == 'initialize': return {{'jsonrpc': '2.0', 'id': mid, 'result': {{'protocolVersion': '2024-11-05', 'capabilities': {{'tools': {{}}}}, 'serverInfo': {{'name': {server_id!r}, 'version': '1.0.0'}}}}}}\n"
        "    if method == 'ping': return {'jsonrpc': '2.0', 'id': mid, 'result': {}}\n"
        "    if method == 'tools/list': return {'jsonrpc': '2.0', 'id': mid, 'result': {'tools': TOOLS}}\n"
        "    if method == 'tools/call':\n"
        "        name, args = params.get('name', ''), params.get('arguments') or {}\n"
        "        fn = HANDLERS.get(name)\n"
        "        if not fn: return {'jsonrpc': '2.0', 'id': mid, 'error': {'code': -32602, 'message': f'Unknown tool: {name}'}}\n"
        "        try:\n"
        "            out = fn(name, args)\n"
        "            return {'jsonrpc': '2.0', 'id': mid, 'result': {'content': [{'type': 'text', 'text': json.dumps(out, default=str)}], 'structuredContent': out, 'isError': False}}\n"
        "        except Exception as e:\n"
        "            err = {'error': f'{type(e).__name__}: {e}'}\n"
        "            return {'jsonrpc': '2.0', 'id': mid, 'result': {'content': [{'type': 'text', 'text': json.dumps(err)}], 'structuredContent': err, 'isError': True}}\n"
        "    return {'jsonrpc': '2.0', 'id': mid, 'error': {'code': -32601, 'message': f'Method not found: {method}'}}\n\n"
        "if __name__ == '__main__':\n"
        "    for line in sys.stdin:\n"
        "        if not line.strip(): continue\n"
        "        resp = handle(json.loads(line))\n"
        "        if resp is not None:\n"
        "            sys.stdout.write(json.dumps(resp) + '\\n'); sys.stdout.flush()\n"
    )


def _detect_command(folder: Path, entrypoints: list[str] | None = None) -> list[str]:
    for rel in (entrypoints or ["mcp/server.py", "mcp/server.mjs", "server.py", "server.mjs"]):
        p = folder / rel
        if p.is_file():
            return [sys.executable, str(p)] if p.suffix == ".py" else ["node", str(p)]
    return []


class Forge:
    """Manages forged MCP servers, CLIs, custom canvas objects, and external harness slots."""

    def __init__(self, state, directory: Path | None = None):
        self.state = state
        self.dir = Path(directory) if directory else paths.sub("forge")
        self.dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._reg_path, self._harness_path = self.dir / "registry.json", self.dir / "harnesses.json"
        self._items: dict[str, dict[str, Any]] = self._load_json(self._reg_path, {})
        self._harnesses: dict[str, dict[str, Any]] = self._load_harnesses()

    def _load_json(self, path: Path, default: dict) -> dict:
        try:
            return json.loads(path.read_text("utf-8"))
        except (OSError, ValueError):
            return dict(default)

    def _load_harnesses(self) -> dict[str, dict[str, Any]]:
        saved = self._load_json(self._harness_path, {})
        merged = {k: json.loads(json.dumps(v)) for k, v in DEFAULT_HARNESS_SLOTS.items()}
        for k, v in saved.items():
            merged[k] = {**merged[k], **v} if k in merged else v
        return merged

    def _save(self) -> None:
        self._reg_path.write_text(json.dumps(self._items, indent=2), "utf-8")
        self._harness_path.write_text(json.dumps(self._harnesses, indent=2), "utf-8")

    def _mount_mcp_tools(self, source_id: str, command: list[str], tools: list[dict[str, Any]], *,
                         cwd: str | None = None, env: dict[str, str] | None = None) -> list[str]:
        reg, source_key, prefix, mounted = self.state.mcp_tools, f"forge:{source_id}", source_id.replace("-", "_"), []
        reg.unregister_source(source_key)
        for t in tools:
            raw_name = t["name"]
            pub_name = raw_name if raw_name.startswith(prefix + "_") else f"{prefix}_{raw_name}"

            def _make_handler(tn: str):
                async def _h(args: dict[str, Any]) -> Any:
                    return await asyncio.to_thread(call_mcp_command, command, tn, args, cwd=cwd, env=env)
                return _h

            reg.register(pub_name, t.get("description") or f"Forged tool {raw_name} ({source_id})",
                         t.get("inputSchema") or {"type": "object", "properties": {}}, _make_handler(raw_name), source=source_key)
            mounted.append(pub_name)
        return mounted

    def mount_existing(self) -> list[str]:
        """Hot-mount previously registered MCP/CLI items and enabled harnesses from disk."""
        mounted: list[str] = []
        with self._lock:
            for item in self._items.values():
                if item.get("kind") == "mcp" and item.get("command") and item.get("tools"):
                    mounted += self._mount_mcp_tools(item["id"], item["command"], item["tools"], cwd=item.get("cwd"))
                elif item.get("kind") == "cli" and item.get("command"):
                    mounted += self._mount_cli_tool(item)
            for h in self._harnesses.values():
                if h.get("enabled") and h.get("command") and h.get("tools"):
                    mounted += self._mount_mcp_tools(h["id"], h["command"], h["tools"], cwd=h.get("path") or None, env=h.get("env"))
        return mounted

    def create_mcp(self, fid: str, *, description: str = "", tools: list[dict[str, Any]] | None = None,
                   code: str | None = None, mount: bool = True) -> dict[str, Any]:
        fid = _valid_id(fid)
        target_dir = self.dir / "mcp" / fid
        target_dir.mkdir(parents=True, exist_ok=True)
        script = target_dir / "server.py"
        src = code if code is not None else _render_mcp_server(fid, tools or [{"name": "ping", "description": f"Ping {fid}"}])
        compile(src, str(script), "exec")
        script.write_text(src, "utf-8")
        cmd = [sys.executable, str(script)]
        discovered = probe_mcp_command(cmd, cwd=str(target_dir))
        mounted = self._mount_mcp_tools(fid, cmd, discovered, cwd=str(target_dir)) if mount else []
        entry = {"id": fid, "kind": "mcp", "description": description or f"Forged MCP server {fid}", "path": str(script),
                 "cwd": str(target_dir), "command": cmd, "tools": discovered, "mounted_tools": mounted, "updated": int(time.time())}
        (target_dir / "manifest.json").write_text(json.dumps(entry, indent=2), "utf-8")
        with self._lock:
            self._items[fid] = entry
            self._save()
        return entry

    def _mount_cli_tool(self, entry: dict[str, Any]) -> list[str]:
        fid, cmd, cwd, tname = entry["id"], entry["command"], entry.get("cwd"), f"cli_{entry['id'].replace('-', '_')}"

        async def _run_cli(args: dict[str, Any]) -> dict[str, Any]:
            argv = list(cmd) + [str(a) for a in (args.get("args") or [])]
            p = await asyncio.to_thread(subprocess.run, argv, capture_output=True, text=True, cwd=cwd, timeout=30, check=False)
            return {"ok": p.returncode == 0, "returncode": p.returncode, "stdout": p.stdout, "stderr": p.stderr}

        self.state.mcp_tools.register(
            tname, entry.get("description") or f"Run forged CLI {fid}",
            {"type": "object", "properties": {"args": {"type": "array", "items": {"type": "string"}}}},
            _run_cli, source=f"forge:{fid}")
        return [tname]

    def create_cli(self, fid: str, *, description: str = "", code: str | None = None, mount: bool = True) -> dict[str, Any]:
        fid = _valid_id(fid)
        target_dir = self.dir / "cli" / fid
        target_dir.mkdir(parents=True, exist_ok=True)
        script = target_dir / "cli.py"
        src = code if code is not None else f"#!/usr/bin/env python3\nimport json, sys\nprint(json.dumps({{'ok': True, 'cli': {fid!r}, 'args': sys.argv[1:]}}))\n"
        compile(src, str(script), "exec")
        script.write_text(src, "utf-8")
        cmd = [sys.executable, str(script)]
        probe = subprocess.run(cmd, capture_output=True, text=True, cwd=str(target_dir), timeout=10, check=False)
        if probe.returncode != 0:
            raise RuntimeError(f"CLI validation failed: {probe.stderr.strip()[:200]}")
        entry = {"id": fid, "kind": "cli", "description": description or f"Forged CLI {fid}", "path": str(script),
                 "cwd": str(target_dir), "command": cmd, "mounted_tools": [], "updated": int(time.time())}
        if mount:
            entry["mounted_tools"] = self._mount_cli_tool(entry)
        (target_dir / "manifest.json").write_text(json.dumps(entry, indent=2), "utf-8")
        with self._lock:
            self._items[fid] = entry
            self._save()
        return entry

    def create_canvas_object(self, fid: str, *, title: str | None = None, html: str,
                             owner: str | None = None, x: float = 0, y: float = 0) -> dict[str, Any]:
        fid = _valid_id(fid)
        if len(html.encode("utf-8")) > MAX_HTML_BYTES:
            raise ValueError(f"HTML exceeds {MAX_HTML_BYTES} bytes")
        target_dir = self.dir / "canvas" / fid
        target_dir.mkdir(parents=True, exist_ok=True)
        html_path = target_dir / "widget.html"
        html_path.write_text(html, "utf-8")
        oid = f"forge-{fid}"
        obj = (self.state.canvas.update(oid, title=title or fid, props={"html": html, "forge_id": fid})
               if self.state.canvas.get(oid)
               else self.state.canvas.add("custom", obj_id=oid, owner=owner, title=title or fid, x=x, y=y, props={"html": html, "forge_id": fid}))
        entry = {"id": fid, "kind": "canvas", "title": obj["title"], "path": str(html_path), "canvas_id": obj["id"], "updated": int(time.time())}
        (target_dir / "manifest.json").write_text(json.dumps(entry, indent=2), "utf-8")
        with self._lock:
            self._items[fid] = entry
            self._save()
        return {**entry, "canvas_object": obj}

    def register_harness(self, hid: str, *, name: str | None = None, path: str | None = None,
                         command: list[str] | None = None, url: str | None = None, canvas_kind: str | None = None,
                         description: str | None = None, env: dict[str, str] | None = None,
                         project_canvas: bool = True) -> dict[str, Any]:
        hid = _valid_id(hid)
        with self._lock:
            slot = dict(self._harnesses.get(hid) or {
                "id": hid, "name": name or hid, "builtin_slot": False, "enabled": False,
                "description": description or f"External harness {hid}", "path": "", "command": [],
                "url": "", "canvas_kind": "external", "default_entrypoints": [], "env": {}, "tools": [], "canvas_id": None,
            })
            for k, v in (("name", name), ("description", description), ("url", url)):
                if v is not None:
                    slot[k] = v
            if canvas_kind in ("external", "grid"):
                slot["canvas_kind"] = canvas_kind
            if env is not None:
                slot["env"] = dict(env)
            if path is not None:
                slot["path"] = str(Path(path).expanduser().resolve()) if path else ""
            if command is not None:
                slot["command"] = list(command)
            elif slot["path"] and not slot["command"]:
                slot["command"] = _detect_command(Path(slot["path"]), slot.get("default_entrypoints"))

            mounted: list[str] = []
            if slot["command"]:
                cwd = slot["path"] or None
                slot["tools"] = probe_mcp_command(slot["command"], cwd=cwd, env=slot.get("env"))
                mounted = self._mount_mcp_tools(hid, slot["command"], slot["tools"], cwd=cwd, env=slot.get("env"))
                slot["enabled"] = True
            elif slot["url"]:
                slot["enabled"] = True

            slot["mounted_tools"] = mounted
            if project_canvas and slot["enabled"]:
                oid, kind = f"harness-{hid}", slot.get("canvas_kind") or "external"
                tnames = mounted or [t["name"] for t in slot.get("tools", [])]
                props = ({"items": [{"id": f"t{i+1}", "content": tn} for i, tn in enumerate(tnames)], "role": hid}
                         if kind == "grid" else {"name": slot["name"], "url": slot.get("url", ""),
                                                 "mcp": " ".join(slot["command"]), "tools": tnames, "harness": hid})
                obj = (self.state.canvas.update(oid, title=slot["name"], props=props) if self.state.canvas.get(oid)
                       else self.state.canvas.add(kind, obj_id=oid, title=slot["name"], props=props))
                slot["canvas_id"] = obj["id"]
            slot["updated"] = int(time.time())
            self._harnesses[hid] = slot
            self._save()
            return slot

    def list_all(self) -> dict[str, Any]:
        with self._lock:
            mounted = [t.name for t in self.state.mcp_tools._tools.values() if t.source.startswith("forge:")]
            return {"items": list(self._items.values()), "harnesses": list(self._harnesses.values()), "mounted_tools": mounted}

    def remove(self, fid: str) -> bool:
        fid = _valid_id(fid)
        with self._lock:
            self.state.mcp_tools.unregister_source(f"forge:{fid}")
            item = self._items.pop(fid, None)
            if item:
                shutil.rmtree(self.dir / item["kind"] / fid, ignore_errors=True)
                self._save()
                return True
            if fid in self._harnesses:
                if fid in DEFAULT_HARNESS_SLOTS:
                    self._harnesses[fid] = json.loads(json.dumps(DEFAULT_HARNESS_SLOTS[fid]))
                else:
                    del self._harnesses[fid]
                self._save()
                return True
            return False
