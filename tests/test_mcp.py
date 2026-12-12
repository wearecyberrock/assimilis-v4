"""End-to-end tests for the Assimilis bi-directional MCP server (stdio + HTTP POST /mcp) and CLI."""
from __future__ import annotations

import json
import os
import queue
import subprocess
import sys
import threading
from pathlib import Path
from urllib.parse import quote

from starlette.testclient import TestClient

from core.brain_pool.pool import AccountPool
from core.hands import cdp
from server.app import create_app
from server.state import State
from tests.standins import Script, openai_server

ROOT = Path(__file__).resolve().parent.parent

REQUIRED_TOOLS = {
    "canvas_create_object", "canvas_create_grid", "canvas_show_custom_html", "canvas_show_browser",
    "canvas_show_hologram", "canvas_update_object", "canvas_list_objects", "canvas_link_provenance",
    "hermes_run", "job_start", "memory_recall", "memory_remember", "opinion_add_rule", "memory_dream_now",
    "brain_pool_status", "brain_complete", "browser_action", "desktop_action",
}


STDIO_TIMEOUT = 90.0


def _spawn_stdio(args: list[str], env: dict, log: Path) -> subprocess.Popen:
    """Start a stdio MCP child. Its stderr goes to a file: an undrained stderr pipe fills (~4 KB on Windows) and
    blocks the child, and UTF-8 is forced because Windows pipes default to cp1252."""
    env = {**env, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}
    proc = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log.open("wb"),
                            text=True, encoding="utf-8", errors="replace", cwd=str(ROOT), env=env)
    proc._log = log  # type: ignore[attr-defined]
    return proc


def _send_stdio(proc: subprocess.Popen, payload: dict) -> dict | None:
    assert proc.stdin and proc.stdout
    proc.stdin.write(json.dumps(payload) + "\n")
    proc.stdin.flush()
    if "id" not in payload:
        return None
    box: queue.Queue[str] = queue.Queue()
    threading.Thread(target=lambda: box.put(proc.stdout.readline()), daemon=True).start()
    log = getattr(proc, "_log", None)
    try:
        line = box.get(timeout=STDIO_TIMEOUT)
    except queue.Empty:
        proc.kill()
        raise AssertionError(f"No MCP reply to {payload.get('method')} in {STDIO_TIMEOUT}s. "
                             f"stderr={log.read_text('utf-8', 'replace')[-4000:] if log else ''}")
    assert line, f"MCP server closed stdout early. stderr={log.read_text('utf-8', 'replace')[-4000:] if log else ''}"
    return json.loads(line)


def test_mcp_folder_has_no_init_py():
    assert not (ROOT / "mcp" / "__init__.py").exists(), "mcp/ must not have __init__.py so PyPI mcp is never shadowed"


def test_stdio_mcp_subprocess_e2e(data_dir):
    # Register a stand-in provider in data_dir so hermes_run executes a real Hermes turn inside the subprocess.
    srv = openai_server(Script(("ok", "HERMES-STDIO-OK")))
    try:
        pool = AccountPool(data_dir / "brain_pool")
        pool.add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="cheap",
                         models=["m"], base_url=srv.url + "/v1", secret={"api_key": "sk-test"})

        env = {**os.environ, "ASSIMILIS_DATA": str(data_dir), "HERMES_HOME": str(data_dir / "hermes")}
        env.pop("ASSIMILIS_URL", None)
        proc = _spawn_stdio([sys.executable, str(ROOT / "mcp" / "server.py")], env, data_dir / "mcp-stdio.log")
        try:
            init = _send_stdio(proc, {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                                      "params": {"protocolVersion": "2024-11-05", "clientInfo": {"name": "pytest"}}})
            assert init and init["result"]["serverInfo"]["name"] == "assimilis"
            _send_stdio(proc, {"jsonrpc": "2.0", "method": "notifications/initialized"})

            ping = _send_stdio(proc, {"jsonrpc": "2.0", "id": 2, "method": "ping"})
            assert ping and ping["result"] == {}

            listed = _send_stdio(proc, {"jsonrpc": "2.0", "id": 3, "method": "tools/list"})
            names = {t["name"] for t in listed["result"]["tools"]}
            assert REQUIRED_TOOLS.issubset(names), f"Missing tools: {REQUIRED_TOOLS - names}"

            # 100-item Variation Grid
            items = [{"id": f"v{i}", "content": f"variation {i}"} for i in range(1, 101)]
            grid = _send_stdio(proc, {"jsonrpc": "2.0", "id": 4, "method": "tools/call",
                                      "params": {"name": "canvas_create_grid",
                                                 "arguments": {"title": "100 Variants", "items": items}}})
            assert not grid["result"]["isError"]
            gdata = grid["result"]["structuredContent"]
            assert gdata["kind"] == "grid" and gdata["count"] == 100
            assert len(gdata["props"]["items"]) == 100

            # Memory remember + recall + rule + dream
            rem = _send_stdio(proc, {"jsonrpc": "2.0", "id": 5, "method": "tools/call",
                                     "params": {"name": "memory_remember",
                                                "arguments": {"text": "Assimilis V4 speaks MCP over stdio and HTTP"}}})
            assert not rem["result"]["isError"] and rem["result"]["structuredContent"]["id"].startswith("mem-")

            rec = _send_stdio(proc, {"jsonrpc": "2.0", "id": 6, "method": "tools/call",
                                     "params": {"name": "memory_recall", "arguments": {"query": "MCP stdio"}}})
            assert not rec["result"]["isError"]
            assert any("MCP" in r["text"] for r in rec["result"]["structuredContent"]["results"])

            rule = _send_stdio(proc, {"jsonrpc": "2.0", "id": 7, "method": "tools/call",
                                      "params": {"name": "opinion_add_rule",
                                                 "arguments": {"rule": "Always keep MCP responses concise"}}})
            assert not rule["result"]["isError"] and rule["result"]["structuredContent"]["id"].startswith("rule-")

            dream = _send_stdio(proc, {"jsonrpc": "2.0", "id": 8, "method": "tools/call",
                                       "params": {"name": "memory_dream_now", "arguments": {}}})
            assert not dream["result"]["isError"] and "facts" in dream["result"]["structuredContent"]

            # Real Hermes run inside the MCP stdio subprocess against the stand-in provider
            hrun = _send_stdio(proc, {"jsonrpc": "2.0", "id": 9, "method": "tools/call",
                                      "params": {"name": "hermes_run",
                                                 "arguments": {"prompt": "say ok", "toolsets": []}}})
            assert not hrun["result"]["isError"]
            hdata = hrun["result"]["structuredContent"]
            assert hdata["ok"] and "HERMES-STDIO-OK" in hdata["text"], hdata
        finally:
            if proc.stdin:
                proc.stdin.close()
            proc.wait(timeout=15)
    finally:
        srv.stop()


def test_http_mcp_endpoint_and_browser_action(data_dir, monkeypatch):
    srv = openai_server(Script(("ok", "BRAIN-HTTP-OK")))
    state = State()
    state.pool.add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="cheap",
                           models=["m"], base_url=srv.url + "/v1", secret={"api_key": "sk-http"})

    # Stub browser when Chrome is not installed; use a real headless browser when available?
    # Keep HTTP test fast and deterministic by testing browser_action through state.browser.
    calls: list[tuple[str, dict]] = []

    class FakeBrowser:
        def running(self):
            return True

        def info(self):
            return {"title": "MCP Browser", "url": "https://example.com"}

        def start(self, headless=True):
            calls.append(("start", {"headless": headless}))
            return self.info()

        def stop(self):
            calls.append(("stop", {}))
            return True

        def shot(self, quality=70):
            return b"\xff\xd8\xffFAKEJPEG"

        def act(self, action, **kw):
            calls.append((action, kw))
            if action == "goto":
                return {"ok": True, "title": "Loaded", "url": kw.get("url", "")}
            if action == "text":
                return {"ok": True, "text": "Hello from MCP browser"}
            raise ValueError(f"unknown action {action}")

    state.__dict__["browser"] = FakeBrowser()
    app = create_app(state)
    try:
        with TestClient(app) as c:
            meta = c.get("/mcp")
            assert meta.status_code == 200 and meta.json()["ok"]

            def rpc(method: str, params: dict | None = None, req_id: int = 1):
                r = c.post("/mcp", json={"jsonrpc": "2.0", "id": req_id, "method": method, "params": params or {}})
                assert r.status_code == 200, r.text
                return r.json()

            assert rpc("initialize")["result"]["serverInfo"]["name"] == "assimilis"
            assert rpc("ping")["result"] == {}
            tool_names = {t["name"] for t in rpc("tools/list")["result"]["tools"]}
            assert REQUIRED_TOOLS.issubset(tool_names)

            # Canvas tools over HTTP /mcp
            note = rpc("tools/call", {"name": "canvas_create_object", "arguments": {"kind": "note", "title": "Seed"}})["result"]["structuredContent"]
            html_obj = rpc("tools/call", {"name": "canvas_show_custom_html", "arguments": {"html": "<h1>Hi</h1>", "title": "Widget"}})["result"]["structuredContent"]
            holo = rpc("tools/call", {"name": "canvas_show_hologram", "arguments": {"model": "human", "color": "magenta"}})["result"]["structuredContent"]
            brow_obj = rpc("tools/call", {"name": "canvas_show_browser", "arguments": {"url": "https://example.com"}})["result"]["structuredContent"]
            assert html_obj["kind"] == "custom" and holo["kind"] == "hologram" and brow_obj["kind"] == "browser"

            upd = rpc("tools/call", {"name": "canvas_update_object", "arguments": {"id": html_obj["id"], "x": 120, "y": 45}})["result"]["structuredContent"]
            assert (upd["x"], upd["y"]) == (120, 45)

            linked = rpc("tools/call", {"name": "canvas_link_provenance", "arguments": {"id": html_obj["id"], "sources": [note["id"]]}})["result"]["structuredContent"]
            assert linked["provenance"] == [note["id"]]

            listed = rpc("tools/call", {"name": "canvas_list_objects", "arguments": {}})["result"]["structuredContent"]
            assert listed["count"] >= 4

            # Brain Pool + Desktop + Browser actions over HTTP /mcp
            bp = rpc("tools/call", {"name": "brain_pool_status"})["result"]["structuredContent"]
            assert len(bp["accounts"]) == 1

            comp = rpc("tools/call", {"name": "brain_complete", "arguments": {"prompt": "hi"}})["result"]["structuredContent"]
            assert comp["text"] == "BRAIN-HTTP-OK"

            desk = rpc("tools/call", {"name": "desktop_action", "arguments": {"action": "info"}})["result"]["structuredContent"]
            assert desk["ok"] and desk["platform"]

            goto_res = rpc("tools/call", {"name": "browser_action", "arguments": {"action": "goto", "url": "https://example.com"}})["result"]["structuredContent"]
            assert goto_res["ok"] and goto_res["title"] == "Loaded"
            txt_res = rpc("tools/call", {"name": "browser_action", "arguments": {"action": "text"}})["result"]["structuredContent"]
            assert txt_res["text"] == "Hello from MCP browser"
            shot_res = rpc("tools/call", {"name": "browser_action", "arguments": {"action": "shot"}})["result"]["structuredContent"]
            assert shot_res["ok"] and shot_res["mime"] == "image/jpeg"
            assert ("goto", {"url": "https://example.com"}) in calls

            # Unknown tool returns JSON-RPC error -32602
            bad = rpc("tools/call", {"name": "no_such_tool"})
            assert bad["error"]["code"] == -32602
    finally:
        srv.stop()


def test_cli_subcommands_and_mcp_flag(data_dir):
    env = {**os.environ, "ASSIMILIS_DATA": str(data_dir), "HERMES_HOME": str(data_dir / "hermes")}
    env.pop("ASSIMILIS_URL", None)

    def run_cli(*args: str) -> dict:
        p = subprocess.run([sys.executable, str(ROOT / "cli.py"), *args],
                           capture_output=True, text=True, cwd=str(ROOT), env=env, timeout=20, check=True)
        return json.loads(p.stdout)

    tools_out = run_cli("tools")
    assert REQUIRED_TOOLS.issubset({t["name"] for t in tools_out["tools"]})

    saved = run_cli("memory-remember", "--text", "CLI stores facts in the vault")
    assert saved["id"].startswith("mem-")
    recalled = run_cli("memory-recall", "--query", "CLI stores facts")
    assert any("CLI stores facts" in r["text"] for r in recalled["results"])

    # cli.py --mcp speaks stdio JSON-RPC
    proc = _spawn_stdio([sys.executable, str(ROOT / "cli.py"), "--mcp"], env, data_dir / "cli-mcp.log")
    try:
        pong = _send_stdio(proc, {"jsonrpc": "2.0", "id": 99, "method": "ping"})
        assert pong and pong["result"] == {}
    finally:
        if proc.stdin:
            proc.stdin.close()
        proc.wait(timeout=15)


def test_cli_subcommand_url_does_not_clobber_server_url(data_dir):
    import importlib.util
    # Load v4's cli.py by path: vendor/hermes-agent also has a top-level cli.py that may already be on sys.path.
    spec = importlib.util.spec_from_file_location("assimilis_cli", ROOT / "cli.py")
    cli = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cli)
    from core.mcp_tools import ToolRegistry
    state = State()
    parser = cli._build_parser(ToolRegistry(state).list_tools())
    ns = parser.parse_args(["--url", "http://127.0.0.1:8780", "forge-register-harness",
                            "--id", "carmic-v2", "--url", "http://127.0.0.1:4310"])
    assert ns._server_url == "http://127.0.0.1:8780"
    assert ns.url == "http://127.0.0.1:4310"
