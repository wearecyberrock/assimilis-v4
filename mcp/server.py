"""Assimilis as an MCP server over stdio (line-delimited JSON-RPC 2.0). Add it to Claude Code, Codex or Antigravity:
    {"command": "<repo>/.venv/bin/python", "args": ["<repo>/mcp/server.py"]}      (or ./start.sh --mcp)
If Assimilis is running (ASSIMILIS_URL, default http://127.0.0.1:8780) the tools call it; otherwise they run against
an in-process Assimilis on the same ./data, so it also works on its own. The JSON-RPC handling is the donor's
server/mcp_server.py handle_jsonrpc_message / _run_stdio_jsonrpc, with the tool table from core/mcp_tools.py."""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core import mcp_tools as tools  # noqa: E402  (mcp/ has no __init__.py so the real `mcp` package is never shadowed)

VERSION = "4.0.0"


def rpc(msg: Any, call) -> dict | None:
    """One JSON-RPC message -> its response (None for notifications). Shared with POST /mcp."""
    if not isinstance(msg, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    method, rid = str(msg.get("method") or ""), msg.get("id")
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
    if method.startswith("notifications/"):
        return None
    if method == "initialize":
        return {"jsonrpc": "2.0", "id": rid, "result": {"protocolVersion": params.get("protocolVersion") or "2024-11-05",
                                                        "capabilities": {"tools": {"listChanged": True}},
                                                        "serverInfo": {"name": "assimilis", "version": VERSION}}}
    if method == "ping":
        return {"jsonrpc": "2.0", "id": rid, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": rid, "result": {"tools": tools.describe()}}
    if method == "tools/call":
        try:
            out, err = tools.run(call, str(params.get("name") or ""), params.get("arguments")), False
            err = isinstance(out, dict) and "error" in out and not out.get("ok")
        except Exception as e:  # noqa: BLE001 - a failed tool is a tool error, never a dead server
            out, err = {"error": f"{type(e).__name__}: {e}"}, True
        return {"jsonrpc": "2.0", "id": rid, "result": {"content": [{"type": "text", "text": json.dumps(out, default=str)}],
                                                        "isError": err}}
    return {"jsonrpc": "2.0", "id": rid, "error": {"code": -32601, "message": f"Method not found: {method}"}}


def http_call(base: str, token: str = ""):
    def call(method: str, path: str, body: Any = None) -> Any:
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(base.rstrip("/") + path, data=data, method=method,
                                     headers={"content-type": "application/json", **({"authorization": f"Bearer {token}"} if token else {})})
        try:
            with urllib.request.urlopen(req, timeout=600) as r:
                return json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            try:
                return json.loads(e.read() or b"{}") | {"status": e.code}
            except ValueError:
                return {"error": f"HTTP {e.code}", "status": e.code}
    return call


def app_call(app):
    """Calls into an Assimilis app in this process (no network, loopback rights)."""
    from starlette.testclient import TestClient
    client = TestClient(app, raise_server_exceptions=False)

    def call(method: str, path: str, body: Any = None) -> Any:
        r = client.request(method, path, json=body)
        try:
            out = r.json()
        except ValueError:
            out = {"text": r.text}
        return out | {"status": r.status_code} if r.status_code >= 400 and isinstance(out, dict) else out
    return call


def connect():
    """The running server if it answers, else an in-process one."""
    base = os.environ.get("ASSIMILIS_URL", f"http://127.0.0.1:{os.environ.get('ASSIMILIS_PORT', '8780')}")
    try:
        urllib.request.urlopen(base + "/health", timeout=1.5).read()
        token_file = ROOT / "data" / "server.token"
        return http_call(base, os.environ.get("ASSIMILIS_TOKEN") or (token_file.read_text().strip() if token_file.exists() else ""))
    except OSError:
        from server.app import create_app
        from server.state import State
        return app_call(create_app(State()))  # no base_url: Hermes gets its own private gateway in this process


def main() -> None:
    out = sys.stdout
    sys.stdout = sys.stderr  # anything a tool prints (Hermes logs) goes to stderr; stdout carries only JSON-RPC
    call = None
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            resp = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        else:
            if call is None and isinstance(msg, dict) and msg.get("method") == "tools/call":
                call = connect()  # connect lazily: initialize and tools/list answer instantly
            resp = rpc(msg, call)
        if resp is not None:
            out.write(json.dumps(resp) + "\n")
            out.flush()


if __name__ == "__main__":
    main()
