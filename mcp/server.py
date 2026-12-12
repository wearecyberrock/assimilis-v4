#!/usr/bin/env python3
"""Assimilis stdio JSON-RPC 2.0 MCP server.

Run directly (`python mcp/server.py` or `./start.sh --mcp`). The `mcp/` folder intentionally has
NO `__init__.py` so it never shadows the PyPI `mcp` package installed inside `.venv`.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MCP_DIR = Path(__file__).resolve().parent
sys.path = [p for p in sys.path if Path(p or ".").resolve() != MCP_DIR]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core.mcp_tools import ToolRegistry, handle_jsonrpc  # noqa: E402
from server.state import State  # noqa: E402


def _forward_http(url: str, raw: bytes, token: str | None) -> dict | list | None:
    headers = {"content-type": "application/json", "accept": "application/json"}
    if token:
        headers["authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url.rstrip("/") + "/mcp", data=raw, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            body = resp.read()
            return json.loads(body.decode("utf-8")) if body.strip() else None
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        try:
            return json.loads(body)
        except ValueError:
            return {"jsonrpc": "2.0", "id": None, "error": {"code": -32000, "message": f"HTTP {e.code}: {body[:200]}"}}


async def serve_stdio(*, server_url: str | None = None, token: str | None = None,
                      state: State | None = None) -> None:
    # Windows pipes default to cp1252: read and write UTF-8, and never let an unencodable log line kill the server.
    for stream, errors in ((sys.stdin, "replace"), (sys.stdout, "strict"), (sys.stderr, "backslashreplace")):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors=errors)
    # Keep protocol output exclusively on the original stdout; redirect stray prints (e.g. Hermes) to stderr.
    proto_out = sys.stdout
    sys.stdout = sys.stderr
    own_state = state is None and not server_url
    st = state or (None if server_url else State())
    registry = st.mcp_tools if st is not None else None

    try:
        while True:
            line = await asyncio.to_thread(sys.stdin.readline)
            if not line:
                break
            text = line.strip()
            if not text:
                continue
            try:
                msg = json.loads(text)
            except ValueError as e:
                resp = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": f"Parse error: {e}"}}
                proto_out.write(json.dumps(resp, separators=(",", ":")) + "\n")
                proto_out.flush()
                continue

            if server_url:
                resp = await asyncio.to_thread(_forward_http, server_url, text.encode("utf-8"), token)
            else:
                assert registry is not None
                resp = await handle_jsonrpc(msg, registry)

            if resp is not None:
                proto_out.write(json.dumps(resp, separators=(",", ":"), default=str) + "\n")
                proto_out.flush()
    finally:
        sys.stdout = proto_out
        if own_state and st is not None and "seam" in st.__dict__:
            st.seam.close()


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Assimilis MCP stdio server (JSON-RPC 2.0)")
    p.add_argument("--url", default=os.environ.get("ASSIMILIS_URL", ""), help="Optional running Assimilis HTTP URL to proxy to")
    p.add_argument("--token", default=os.environ.get("ASSIMILIS_TOKEN", ""), help="Optional Bearer token for --url")
    args = p.parse_args(argv)
    asyncio.run(serve_stdio(server_url=args.url.strip() or None, token=args.token.strip() or None))


if __name__ == "__main__":
    main()
