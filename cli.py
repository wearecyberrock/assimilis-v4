#!/usr/bin/env python3
"""Assimilis CLI: mirrors every MCP tool as a subcommand + `--mcp` stdio server mode.

Examples:
  python cli.py --mcp
  python cli.py tools
  python cli.py memory-remember --text "Shakir prefers graphite"
  python cli.py memory-recall --query "graphite"
  python cli.py canvas-create-grid --title "Concepts" --items '["A","B","C"]'
  python cli.py call brain_pool_status
"""
from __future__ import annotations

import argparse
import asyncio
import importlib.util
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core.mcp_tools import ToolRegistry  # noqa: E402
from server.state import State  # noqa: E402


def _load_mcp_server_module():
    path = ROOT / "mcp" / "server.py"
    spec = importlib.util.spec_from_file_location("assimilis_mcp_server", path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _parse_value(raw: str, schema: dict[str, Any]) -> Any:
    t = schema.get("type")
    if t == "boolean":
        low = raw.strip().lower()
        if low in ("1", "true", "yes", "on"):
            return True
        if low in ("0", "false", "no", "off"):
            return False
        raise ValueError(f"expected boolean, got {raw!r}")
    if t == "integer":
        return int(raw)
    if t == "number":
        return float(raw)
    if t in ("object", "array"):
        return json.loads(raw)
    return raw


def _rpc_http(url: str, token: str, method: str, params: dict[str, Any] | None = None) -> Any:
    payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}).encode("utf-8")
    headers = {"content-type": "application/json", "accept": "application/json"}
    if token:
        headers["authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url.rstrip("/") + "/mcp", data=payload, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code}: {e.read().decode('utf-8', errors='replace')[:300]}") from e
    if "error" in data:
        raise RuntimeError(data["error"].get("message", str(data["error"])))
    return data.get("result")


def _build_parser(tools: list[dict[str, Any]]) -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="assimilis", description="Assimilis V4 CLI & MCP interface")
    p.add_argument("--mcp", action="store_true", help="Run the stdio JSON-RPC 2.0 MCP server")
    p.add_argument("--url", dest="_server_url", default=os.environ.get("ASSIMILIS_URL", ""), help="Optional running Assimilis server URL")
    p.add_argument("--token", dest="_server_token", default=os.environ.get("ASSIMILIS_TOKEN", ""), help="Optional Bearer token")
    sub = p.add_subparsers(dest="cmd")

    sub.add_parser("tools", help="List all available Assimilis MCP tools")
    sub.add_parser("serve", help="Start the Assimilis HTTP server")

    call_p = sub.add_parser("call", help="Call any tool by name with JSON --args")
    call_p.add_argument("tool_name", help="Tool name (e.g. canvas_create_grid)")
    call_p.add_argument("--args", default="{}", help="JSON object of tool arguments")

    for t in tools:
        name = t["name"]
        kebab = name.replace("_", "-")
        aliases = [name] if kebab != name else []
        sp = sub.add_parser(kebab, aliases=aliases, help=t.get("description", ""))
        sp.set_defaults(_tool_name=name, _tool_schema=t.get("inputSchema", {}))
        sp.add_argument("--args", default="", help="Optional JSON object merged with flags")
        props = (t.get("inputSchema") or {}).get("properties") or {}
        for pname, pspec in props.items():
            flag = "--" + pname.replace("_", "-")
            flags = [flag] if "_" not in pname else [flag, "--" + pname]
            ptype = pspec.get("type", "string")
            help_txt = pspec.get("description") or f"({ptype})"
            sp.add_argument(*flags, dest=pname, default=None, help=help_txt)
    return p


def _collect_args(ns: argparse.Namespace, schema: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = json.loads(ns.args) if getattr(ns, "args", "") else {}
    props = schema.get("properties") or {}
    for pname, pspec in props.items():
        val = getattr(ns, pname, None)
        if val is not None:
            out[pname] = _parse_value(val, pspec)
    return out


async def _run_async(raw_argv: list[str]) -> int:
    state = State()
    reg = ToolRegistry(state)
    parser = _build_parser(reg.list_tools())
    ns = parser.parse_args(raw_argv)

    if not ns.cmd:
        parser.print_help()
        return 0

    url = (ns._server_url or "").strip()
    token = (ns._server_token or "").strip()

    try:
        if ns.cmd == "serve":
            from server.app import main as serve_main
            serve_main()
            return 0

        if ns.cmd == "tools":
            res = _rpc_http(url, token, "tools/list") if url else {"tools": reg.list_tools()}
            print(json.dumps(res, indent=2))
            return 0

        if ns.cmd == "call":
            tname = ns.tool_name
            targs = json.loads(ns.args) if ns.args else {}
        else:
            tname = ns._tool_name
            targs = _collect_args(ns, ns._tool_schema)

        if url:
            res = _rpc_http(url, token, "tools/call", {"name": tname, "arguments": targs})
            out = res.get("structuredContent", res) if isinstance(res, dict) else res
            if isinstance(res, dict) and res.get("isError"):
                print(json.dumps(out, indent=2, default=str), file=sys.stderr)
                return 1
        else:
            out = await reg.call(tname, targs)
        print(json.dumps(out, indent=2, default=str))
        return 0
    finally:
        if "seam" in state.__dict__:
            state.seam.close()


def main(argv: list[str] | None = None) -> None:
    raw_argv = list(sys.argv[1:] if argv is None else argv)
    if "--mcp" in raw_argv:
        idx = raw_argv.index("--mcp")
        _load_mcp_server_module().main(raw_argv[:idx] + raw_argv[idx + 1:])
        return
    try:
        code = asyncio.run(_run_async(raw_argv))
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"error": f"{type(e).__name__}: {e}"}), file=sys.stderr)
        sys.exit(1)
    sys.exit(code)


if __name__ == "__main__":
    main()
