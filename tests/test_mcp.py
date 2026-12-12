"""Assimilis as an MCP server: the stdio server in a real subprocess (initialize, tools/list, a 100-item grid, memory,
hermes_run on a stand-in model), MCP over HTTP at /mcp (including browser_action on a real Chrome), and cli.py."""
import json
import os
import socket
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote

import pytest
from starlette.testclient import TestClient

from core.brain_pool.pool import AccountPool
from core.hands import cdp
from server.app import create_app
from server.state import State
from tests.standins import Script, openai_server

ROOT = Path(__file__).resolve().parent.parent


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close()
    return p


class Stdio:
    def __init__(self, env):
        self.p = subprocess.Popen([sys.executable, str(ROOT / "mcp" / "server.py")], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  text=True, env=env, cwd=ROOT)
        self.n = 0

    def send(self, method, params=None, notify=False):
        self.n += 1
        msg = {"jsonrpc": "2.0", "method": method, **({} if notify else {"id": self.n}), **({"params": params} if params else {})}
        self.p.stdin.write(json.dumps(msg) + "\n"); self.p.stdin.flush()
        return None if notify else json.loads(self.p.stdout.readline())

    def tool(self, name, **args):
        r = self.send("tools/call", {"name": name, "arguments": args})["result"]
        return json.loads(r["content"][0]["text"]), r["isError"]

    def close(self):
        self.p.stdin.close(); self.p.wait(10)


def test_stdio_server_end_to_end(data_dir):
    srv = openai_server(Script(("ok", "Hermes answered over MCP")))
    AccountPool(data_dir / "brain_pool").add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="cheap",
                                                     models=["m"], base_url=srv.url + "/v1", secret={"api_key": "sk"})
    env = {**os.environ, "ASSIMILIS_URL": f"http://127.0.0.1:{free_port()}"}  # nothing there: runs in-process on ./data
    s = Stdio(env)
    try:
        init = s.send("initialize", {"protocolVersion": "2024-11-05"})["result"]
        assert init["serverInfo"]["name"] == "assimilis"
        assert s.send("notifications/initialized", notify=True) is None
        names = {t["name"] for t in s.send("tools/list")["result"]["tools"]}
        assert {"canvas_create_grid", "hermes_run", "hermes_delegate", "memory_recall", "memory_remember", "opinion_add_rule",
                "memory_dream_now", "brain_pool_status", "brain_complete", "browser_action"} <= names
        grid, err = s.tool("canvas_create_grid", title="Logos", count=100)
        assert not err and grid["kind"] == "grid" and len(grid["props"]["items"]) == 100
        listed, _ = s.tool("canvas_list")
        assert any(o["id"] == grid["id"] for o in listed["objects"])
        s.tool("memory_remember", text="The deploy branch is main")
        rec, _ = s.tool("memory_recall", query="deploy branch")
        assert rec["results"][0]["text"] == "The deploy branch is main"
        run, err = s.tool("hermes_run", prompt="status?")
        assert not err and run["text"] == "Hermes answered over MCP"
        bad, err = s.tool("canvas_create_object", kind="spaceship")
        assert err and "unknown kind" in bad["error"]
        _, err = s.tool("no_such_tool")
        assert err
        s.p.stdin.write("not json\n"); s.p.stdin.flush()
        assert json.loads(s.p.stdout.readline())["error"]["code"] == -32700
    finally:
        s.close(); srv.stop()


@pytest.mark.skipif(not cdp.find_browser(), reason="no Chrome/Edge/Chromium on this machine")
def test_http_mcp_and_browser_action(monkeypatch):
    port = free_port()
    monkeypatch.setattr(cdp, "DEFAULT_PORT", port)
    page = "data:text/html," + quote("<title>MCP page</title><p>Hello from the hands</p>")
    with TestClient(create_app(State())) as c:
        rpc = lambda name, **a: c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",  # noqa: E731
                                                     "params": {"name": name, "arguments": a}}).json()["result"]
        try:
            r = rpc("browser_action", action="goto", url=page)
            assert not r["isError"] and json.loads(r["content"][0]["text"])["title"] == "MCP page"
            r = rpc("browser_action", action="text")
            assert "Hello from the hands" in r["content"][0]["text"]
        finally:
            c.post("/api/pc/browser/stop")
        batch = c.post("/mcp", json=[{"jsonrpc": "2.0", "id": 1, "method": "ping"},
                                     {"jsonrpc": "2.0", "method": "notifications/initialized"}]).json()
        assert batch == [{"jsonrpc": "2.0", "id": 1, "result": {}}]
        assert c.post("/mcp", json={"jsonrpc": "2.0", "method": "notifications/x"}).status_code == 202


def test_cli(data_dir):
    env = {**os.environ, "ASSIMILIS_URL": f"http://127.0.0.1:{free_port()}"}
    run = lambda *a: subprocess.run([sys.executable, str(ROOT / "cli.py"), *a], capture_output=True, text=True, env=env, cwd=ROOT)  # noqa: E731
    assert "canvas_create_grid" in run("tools").stdout
    out = run("opinion_add_rule", "rule=Date every report", "scope=writer")
    assert out.returncode == 0 and json.loads(out.stdout)["scope"] == "writer"
    assert run("no_such_tool").returncode == 2
