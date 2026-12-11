"""End to end: real Hermes AIAgent -> Brain Pool gateway -> stand-in providers, running a real tool task."""
import pytest

from core.agent import HermesSeam
from core.brain_pool.gateway import Gateway
from core.brain_pool.pool import Policy
from core.memory.vault import Vault
from tests.standins import Script, claude_server, codex_server, ollama_server, openai_server


@pytest.fixture
def seam(router, data_dir):
    gw = Gateway(router, key="test-key")
    s = HermesSeam(gw, vault=Vault(data_dir / "vault"))
    yield s
    s.close()


def tool_task(path):
    return Script(("tool", "read_file", {"path": str(path)}), ("ok", "The file says: SECRET-42"))


def check(res, expect_provider):
    assert res.ok, res.error
    assert "SECRET-42" in res.text
    tool_msgs = [m for m in res.messages if m.get("role") == "tool"]
    assert tool_msgs and "SECRET-42" in str(tool_msgs[0].get("content"))  # Hermes really ran read_file
    assert {r["provider"] for r in res.routes} == {expect_provider}
    assert len(res.routes) == 2  # tool call turn + final answer turn


def secret_file(tmp_path):
    f = tmp_path / "secret.txt"
    f.write_text("SECRET-42")
    return f


def test_tool_task_on_oauth_account(seam, pool, tmp_path):
    script = tool_task(secret_file(tmp_path))
    srv = codex_server(script)
    pool.add_account(provider="codex", adapter="oauth_codex", kind="oauth", tier="frontier", models=["gpt-5"],
                     base_url=srv.url, secret={"access_token": "tok"})
    check(seam.run("read the secret file", toolsets=["file"], policy=Policy(tier="frontier")), "codex")
    srv.stop()


def test_tool_task_on_api_key(seam, pool, tmp_path):
    srv = openai_server(tool_task(secret_file(tmp_path)))
    pool.add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="frontier", models=["m"],
                     base_url=srv.url + "/v1", secret={"api_key": "sk"})
    check(seam.run("read the secret file", toolsets=["file"], policy=Policy(tier="frontier")), "openrouter")
    srv.stop()


def test_tool_task_on_local_ollama(seam, pool, tmp_path):
    srv = ollama_server(tool_task(secret_file(tmp_path)))
    pool.add_account(provider="ollama", adapter="openai_compat", kind="local", tier="local", models=["llama3"],
                     base_url=srv.url + "/v1")
    check(seam.run("read the secret file", toolsets=["file"], policy=Policy(local_only=True)), "ollama")
    srv.stop()


def test_forced_429_fails_over_mid_task(seam, pool, tmp_path):
    limited, backup = claude_server(Script(("status", 429))), openai_server(tool_task(secret_file(tmp_path)))
    pool.add_account(provider="claude", adapter="oauth_claude", kind="oauth", tier="frontier", models=["c"],
                     base_url=limited.url, secret={"access_token": "t"}, account_id="claude-1")
    pool.add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="frontier", models=["m"],
                     base_url=backup.url + "/v1", secret={"api_key": "sk"})
    res = seam.run("read the secret file", toolsets=["file"], policy=Policy(tier="frontier"))
    assert res.ok and "SECRET-42" in res.text, res.error
    assert res.routes[0]["failovers"][0]["error"] == "rate_limited"
    assert pool.public("claude-1")["cooling"] > 0
    limited.stop(); backup.stop()


def test_role_rules_and_recalled_memory_reach_the_prompt(seam, pool):
    srv_script = Script(("ok", "done"))
    srv = openai_server(srv_script)
    pool.add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="cheap", models=["m"],
                     base_url=srv.url + "/v1", secret={"api_key": "sk"})
    seam.vault.remember("Shakir prefers graphite themes on the dashboard", owner="owner")
    seam.vault.remember("Unrelated fact about bananas", owner="owner")
    seam.vault.add_rule("never use em dashes", scope="engineer")
    res = seam.run("which theme does the dashboard use?", role="engineer", toolsets=[])
    assert res.ok, res.error
    system = srv_script.calls[0]["body"]["messages"][0]["content"]
    assert "graphite themes" in system and "bananas" not in system
    assert "never use em dashes" in system and "Keep files under 400 lines" in system
    srv.stop()
