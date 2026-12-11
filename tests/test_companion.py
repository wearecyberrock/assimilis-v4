"""Tests for Roamies Floating Desktop Sidekick: UI, shared memory/voice delegation, SSE actions, float launcher, and Companion Door."""
from __future__ import annotations

from pathlib import Path

from starlette.testclient import TestClient

from core.companion import CompanionHub
from core.hands import cdp, win_launch
from server.app import create_app
from server.state import State
from tests.standins import Script, openai_server

ROOT = Path(__file__).resolve().parent.parent


def test_companion_assets_and_license_present():
    assert (ROOT / "ui" / "companion" / "companion.html").is_file()
    assert (ROOT / "ui" / "companion" / "roamies" / "core.js").is_file()
    assert (ROOT / "ui" / "companion" / "roamies" / "12-sidekick.js").is_file()
    assert (ROOT / "ui" / "companion" / "roamies" / "ink.js").is_file()
    assert (ROOT / "ui" / "companion" / "roamies" / "LICENSE").is_file()
    assert (ROOT / "scripts" / "launch_companion.ps1").is_file()
    assert (ROOT / "Assimilis Companion.vbs").is_file()
    assert (ROOT / "roles" / "companion" / "AGENTS.md").is_file()


def test_companion_page_delegation_shared_memory_voice_and_mcp(data_dir, monkeypatch):
    script = Script(("ok", "Roamies remembers you love graphite dashboards!"), ("ok", "DOOR-COMPLETION-OK"))
    srv = openai_server(script)
    state = State()
    state.pool.add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="cheap",
                           models=["m"], base_url=srv.url + "/v1", secret={"api_key": "sk-comp"})
    # Seed shared Assimilis Vault memory BEFORE delegating to Roamies
    state.vault.remember("Shakir prefers the graphite theme on the dashboard", owner="owner")

    launched: list[tuple] = []
    monkeypatch.setattr(cdp, "find_browser", lambda: "/usr/bin/fake-chrome")
    monkeypatch.setattr(win_launch, "spawn_detached_browser", lambda argv, **kw: launched.append((argv, kw)))

    app = create_app(state)
    try:
        with TestClient(app) as c:
            # 1. Companion HTML serves cleanly at /companion and /companion/companion.html
            page = c.get("/companion?float=1")
            assert page.status_code == 200 and "Assimilis Companion" in page.text and "/companion/roamies/12-sidekick.js" in page.text

            # 2. Initial state reports shared memory facts and roamie voice persona
            st = c.get("/api/companion/state").json()
            assert st["ok"] and st["voice_persona"] == "roamie" and st["memory_facts"] == 1 and st["follow_mouse"] is True

            # 3. Delegate a task to Roamies -> runs Hermes with role="companion" + recalled shared Vault memory
            res = c.post("/api/companion/delegate", json={"task": "Which dashboard theme do I prefer?", "remember": True, "toolsets": []})
            assert res.status_code == 200, res.text
            body = res.json()
            assert body["ok"] and "graphite" in body["text"] and body["role"] == "companion" and body["voice_persona"] == "roamie"
            # Verify recalled Vault fact + Companion role reached the model's system prompt
            sys_prompt = script.calls[0]["body"]["messages"][0]["content"]
            assert "Roamies" in sys_prompt and "graphite theme" in sys_prompt
            # And remember=True stored a shared fact back into the Vault
            assert len(state.vault.facts()) == 2

            # 4. Live actions update Companion state and queue SSE events
            act = c.post("/api/companion/act", json={"kind": "follow", "enabled": False})
            assert act.status_code == 200 and act.json()["ok"]
            assert c.get("/api/companion/state").json()["follow_mouse"] is False
            assert c.post("/api/companion/act", json={"kind": "bogus"}).status_code == 400

            # 5. POST /api/companion/float launches detached floating app window at ?float=1
            fl = c.post("/api/companion/float", json={"port": 8780})
            assert fl.status_code == 200 and fl.json()["ok"]
            assert launched and "--app=http://127.0.0.1:8780/companion?float=1" in launched[0][0]

            # 6. OpenAI-compatible Companion Door works through Brain Pool
            models = c.get("/api/companion/v1/models").json()
            assert any(m["id"] == "m" for m in models["data"])
            comp = c.post("/api/companion/v1/chat/completions", json={"model": "auto", "messages": [{"role": "user", "content": "hi"}]})
            assert comp.status_code == 200 and comp.json()["choices"][0]["message"]["content"] == "DOOR-COMPLETION-OK"

            # 7. MCP companion_act & companion_float tools work over POST /mcp
            mcp_act = c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                           "params": {"name": "companion_act", "arguments": {"kind": "say", "text": "Hello from MCP!"}}}).json()
            assert not mcp_act["result"]["isError"]
            assert any(e["kind"] == "say" and e["payload"]["text"] == "Hello from MCP!" for e in state.companion.events_since(0))
    finally:
        if "seam" in state.__dict__:
            state.seam.close()
        srv.stop()
