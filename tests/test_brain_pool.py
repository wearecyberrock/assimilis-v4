import json

import httpx
import pytest

from core.brain_pool import config as bp_config
from core.brain_pool.errors import AllProvidersFailed
from core.brain_pool.pool import Policy
from core.brain_pool.router import Router, parse_ref
from tests.standins import Script, claude_server, codex_server, fake_agy, jwt, ollama_server, openai_server

REQ = {"model": "auto", "messages": [{"role": "user", "content": "ping"}]}
TOOLS = [{"type": "function", "function": {"name": "echo", "description": "d", "parameters": {"type": "object", "properties": {}}}}]


def add_openai(pool, srv, provider="openrouter", **kw):
    kw.setdefault("kind", "api_key")
    kw.setdefault("tier", "cheap")
    return pool.add_account(provider=provider, adapter="openai_compat", models=["m1"], base_url=srv.url + "/v1",
                            secret={"api_key": "sk-test"}, **kw)


async def test_api_key_account_answers_and_hides_secret(pool, router):
    s = Script(("ok", "hello"))
    srv = openai_server(s)
    acc = add_openai(pool, srv, cost_in=1.0, cost_out=2.0)
    resp, meta = await router.complete(REQ)
    assert resp["choices"][0]["message"]["content"] == "hello"
    assert s.calls[0]["headers"]["authorization"] == "Bearer sk-test"
    assert s.calls[0]["body"]["model"] == "m1" and s.calls[0]["body"]["stream"] is False
    assert meta["account"] == acc["id"] and meta["cost"] == pytest.approx((10 * 1 + 5 * 2) / 1e6)
    assert "sk-test" not in json.dumps(pool.list()) and "access_token" not in json.dumps(pool.list())
    assert pool.get(acc["id"])["usage"]["requests"] == 1
    srv.stop()


async def test_local_ollama_model(pool, router):
    srv = ollama_server(Script(("ok", "local answer")))
    pool.add_account(provider="ollama", adapter="openai_compat", kind="local", tier="local", models=["llama3"],
                     base_url=srv.url + "/v1")
    resp, meta = await router.complete({**REQ, "model": "tier:local"})
    assert resp["choices"][0]["message"]["content"] == "local answer" and meta["tier"] == "local"
    srv.stop()


async def test_429_cools_down_and_fails_over_to_next_account_same_provider(pool, router, clock):
    bad, good = openai_server(Script(("status", 429))), openai_server(Script(("ok", "from B")))
    a = add_openai(pool, bad, account_id="or-a")
    add_openai(pool, good, account_id="or-b")
    resp, meta = await router.complete(REQ)
    assert resp["choices"][0]["message"]["content"] == "from B"
    assert meta["failovers"][0]["account"] == "or-a" and meta["failovers"][0]["error"] == "rate_limited"
    assert pool.public("or-a")["cooling"] == pytest.approx(7)  # honours Retry-After
    resp, meta = await router.complete(REQ)  # A is cold now: not even tried
    assert meta["account"] == "or-b" and meta["failovers"] == []
    clock.t += 8
    assert pool.healthy(pool.get("or-a"))
    bad.stop(); good.stop()


async def test_failover_walks_chain_provider_then_local(pool, router):
    """claude (429) -> codex (429) -> openrouter (500) -> local ollama answers."""
    sc, sx, so, sl = (Script(("status", 429)), Script(("status", 429)), Script(("status", 500)), Script(("ok", "local saved us")))
    claude, codex, orr, local = claude_server(sc), codex_server(sx), openai_server(so), ollama_server(sl)
    pool.add_account(provider="claude", adapter="oauth_claude", kind="oauth", tier="frontier", models=["claude-x"],
                     base_url=claude.url, secret={"access_token": "t"})
    pool.add_account(provider="codex", adapter="oauth_codex", kind="oauth", tier="frontier", models=["gpt-x"],
                     base_url=codex.url, secret={"access_token": "t"})
    add_openai(pool, orr, tier="frontier")
    pool.add_account(provider="ollama", adapter="openai_compat", kind="local", tier="local", models=["llama3"],
                     base_url=local.url + "/v1")
    resp, meta = await router.complete({**REQ, "model": "tier:frontier"})
    assert resp["choices"][0]["message"]["content"] == "local saved us"
    assert [f["provider"] for f in meta["failovers"]] == ["claude", "codex", "openrouter"]
    assert [f["error"] for f in meta["failovers"]] == ["rate_limited", "rate_limited", "upstream"]
    for s in (claude, codex, orr, local):
        s.stop()


async def test_all_fail_raises_with_attempt_log(pool, router):
    srv = openai_server(Script(("status", 500)))
    add_openai(pool, srv)
    with pytest.raises(AllProvidersFailed) as e:
        await router.complete(REQ)
    assert e.value.attempts[0]["error"] == "upstream"
    with pytest.raises(AllProvidersFailed):  # now cooling: nothing usable
        await router.complete(REQ)
    srv.stop()


async def test_codex_oauth_tool_call_refresh_and_headers(pool, router, clock):
    script, tok = Script(("tool", "echo", {"x": 1})), Script()
    srv = codex_server(script, tok)
    old = jwt({"https://api.openai.com/auth": {"chatgpt_account_id": "acct-42"}})
    pool.add_account(provider="codex", adapter="oauth_codex", kind="oauth", tier="frontier", models=["gpt-5"],
                     base_url=srv.url, extra={"token_url": srv.url + "/token"}, account_id="cx",
                     secret={"access_token": old, "refresh_token": "R1", "expires_at": clock.t + 10})  # inside skew
    req = {"model": "@codex:gpt-5", "tools": TOOLS, "messages": [
        {"role": "system", "content": "be brief"}, {"role": "user", "content": "go"},
        {"role": "assistant", "content": None, "tool_calls": [{"id": "c0", "type": "function", "function": {"name": "echo", "arguments": "{}"}}]},
        {"role": "tool", "tool_call_id": "c0", "content": "done"}]}
    resp, _ = await router.complete(req)
    call = resp["choices"][0]["message"]["tool_calls"][0]
    assert call["function"]["name"] == "echo" and json.loads(call["function"]["arguments"]) == {"x": 1}
    sent = script.calls[0]["body"]
    assert sent["instructions"] == "be brief" and sent["stream"] is True and sent["store"] is False
    assert sent["input"][1] == {"type": "function_call", "call_id": "c0", "name": "echo", "arguments": "{}"}
    assert sent["input"][2] == {"type": "function_call_output", "call_id": "c0", "output": "done"}
    assert sent["tools"][0]["name"] == "echo"
    assert tok.calls[0]["body"]["grant_type"] == "refresh_token"  # refreshed first
    assert script.calls[0]["headers"]["authorization"] == "Bearer NEW"
    assert pool.secret("cx")["refresh_token"] == "R2"  # rotated token persisted
    srv.stop()


async def test_claude_oauth_translation(pool, router):
    script = Script(("tool", "echo", {"q": "z"}))
    srv = claude_server(script)
    pool.add_account(provider="claude", adapter="oauth_claude", kind="oauth", tier="frontier", models=["claude-x"],
                     base_url=srv.url, secret={"access_token": "tok"})
    req = {"model": "auto", "tools": TOOLS, "messages": [
        {"role": "system", "content": "sys"}, {"role": "user", "content": "a"}, {"role": "user", "content": "b"},
        {"role": "assistant", "content": "t", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "echo", "arguments": "{\"k\":1}"}}]},
        {"role": "tool", "tool_call_id": "c1", "content": "res"}]}
    resp, _ = await router.complete(req)
    body, h = script.calls[0]["body"], script.calls[0]["headers"]
    assert h["authorization"] == "Bearer tok" and "oauth-2025-04-20" in h["anthropic-beta"]
    assert body["system"][0]["text"].startswith("You are Claude Code") and body["system"][1]["text"] == "sys"
    assert [m["role"] for m in body["messages"]] == ["user", "assistant", "user"]  # user,user merged
    assert body["messages"][1]["content"][1] == {"type": "tool_use", "id": "c1", "name": "echo", "input": {"k": 1}}
    assert body["messages"][2]["content"][0]["type"] == "tool_result"
    assert body["tools"][0]["input_schema"]["type"] == "object"
    msg = resp["choices"][0]["message"]
    assert msg["tool_calls"][0]["function"]["name"] == "echo" and resp["choices"][0]["finish_reason"] == "tool_calls"
    srv.stop()


async def test_claude_expired_token_without_refresh_is_auth_failure_and_fails_over(pool, router, clock):
    good = openai_server(Script(("ok", "key account")))
    pool.add_account(provider="claude", adapter="oauth_claude", kind="oauth", tier="frontier", models=["c"],
                     base_url="http://127.0.0.1:1", secret={"access_token": "t", "expires_at": clock.t - 1}, account_id="cl")
    add_openai(pool, good, tier="frontier")
    resp, meta = await router.complete({**REQ, "model": "tier:frontier"})
    assert meta["failovers"][0]["error"] == "auth" and pool.public("cl")["cooling"] > 0
    good.stop()


async def test_antigravity_via_cli_and_tools_skip(pool, router, tmp_path):
    agy = fake_agy(tmp_path / "agy", reply="from agy")
    pool.add_account(provider="antigravity", adapter="oauth_antigravity", kind="oauth", tier="cheap", models=["Gemini 4 Neon (Medium)"],
                     extra={"bin": agy})
    resp, meta = await router.complete({**REQ, "model": "tier:cheap"})
    assert resp["choices"][0]["message"]["content"] == "from agy" and meta["provider"] == "antigravity"
    assert resp["usage"]["prompt_tokens"] == 7
    assert router.plan({**REQ, "model": "tier:cheap", "tools": TOOLS}) == []  # CLI cannot do tool calls


async def test_antigravity_auth_failure_is_reported(pool, router, tmp_path):
    agy = fake_agy(tmp_path / "agy", rc=1, stderr="Not signed in")
    pool.add_account(provider="antigravity", adapter="oauth_antigravity", kind="oauth", tier="cheap", models=["m"], extra={"bin": agy})
    with pytest.raises(AllProvidersFailed) as e:
        await router.complete({**REQ, "model": "tier:cheap"})
    assert e.value.attempts[0]["error"] == "auth"


async def test_private_accounts_are_owner_only_and_shared_are_team_wide(pool, router):
    srv = openai_server(Script(("ok", "x")))
    add_openai(pool, srv, owner="alice", visibility="private", account_id="a-priv")
    add_openai(pool, srv, owner="alice", visibility="shared", account_id="a-shared")
    ids = lambda who: {a.account["id"] for a in router.plan(REQ, Policy(requester=who))}  # noqa: E731
    assert ids("alice") == {"a-priv", "a-shared"} and ids("bob") == {"a-shared"}
    assert [a.account["id"] for a in router.plan(REQ, Policy(requester="alice", prefer_owner="alice"))][0] in ids("alice")
    srv.stop()


async def test_policy_local_only_and_max_cost(pool, router):
    srv = openai_server(Script(("ok", "x")))
    add_openai(pool, srv, cost_in=100.0, cost_out=100.0, account_id="pricey")
    pool.add_account(provider="ollama", adapter="openai_compat", kind="local", tier="local", models=["l"], base_url=srv.url + "/v1", account_id="loc")
    assert [a.account["id"] for a in router.plan(REQ, Policy(local_only=True))] == ["loc"]
    assert [a.account["id"] for a in router.plan(REQ, Policy(max_cost=0.0000001))] == ["loc"]
    srv.stop()


async def test_broken_adapter_is_skipped_not_fatal(pool, monkeypatch):
    import core.brain_pool.adapters as ad
    monkeypatch.setattr(ad, "MODULES", ad.MODULES + ("does_not_exist",))
    monkeypatch.setitem(ad._CLASSES, "does_not_exist", "X")
    r = Router(pool, {**bp_config.load(), "adapters": {"oauth_codex": False}})
    assert "does_not_exist" in r.skipped and r.skipped["oauth_codex"] == "disabled by feature flag"
    assert "openai_compat" in r.adapters and "oauth_claude" in r.adapters


async def test_parallel_dispatch_spreads_across_accounts(pool, router):
    sa, sb = Script(("ok", "A")), Script(("ok", "B"))
    a, b = openai_server(sa), openai_server(sb)
    add_openai(pool, a, account_id="p-a"); add_openai(pool, b, account_id="p-b")
    out = await router.complete_many([REQ] * 6, concurrency=3)
    used = [m["account"] for _, m in out]
    assert used.count("p-a") == 3 and used.count("p-b") == 3
    a.stop(); b.stop()


def test_model_refs():
    assert parse_ref("@openai-codex#acc1:gpt-5") == {"provider": "openai-codex", "account": "acc1", "model": "gpt-5"}
    assert parse_ref("tier:cheap") == {"tier": "cheap"} and parse_ref("auto") == {} and parse_ref("x") == {"model": "x"}


def test_secrets_file_is_private(pool):
    import stat
    pool.add_account(provider="p", adapter="openai_compat", kind="api_key", tier="cheap", models=[], secret={"api_key": "k"})
    assert stat.S_IMODE((pool.dir / "secrets.json").stat().st_mode) == 0o600
