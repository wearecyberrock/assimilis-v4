import json

from starlette.testclient import TestClient

from server.app import create_app
from server.state import State
from tests.standins import Script, openai_server


def test_health_and_routers_each_under_400_lines():
    import pathlib
    with TestClient(create_app(State())) as c:  # the context runs start-up, which records boot_ms
        body = c.get("/health").json()
    assert body["ok"] and "brain" in body["routers"] and 0 <= body["boot_ms"] < 3000
    root = pathlib.Path(__file__).resolve().parent.parent
    for f in list((root / "server").rglob("*.py")) + list((root / "core").rglob("*.py")):
        assert len(f.read_text().splitlines()) < 400, f


def test_account_api_and_completion_and_gateway_mount():
    srv = openai_server(Script(("ok", "via api")))
    c = TestClient(create_app(State()))
    r = c.post("/api/brain/accounts", json={"provider": "openrouter", "adapter": "openai_compat", "kind": "api_key",
                                            "tier": "cheap", "models": ["m"], "base_url": srv.url + "/v1",
                                            "secret": {"api_key": "sk-secret"}, "owner": "alice"})
    assert r.status_code == 201 and "sk-secret" not in r.text
    out = c.post("/api/brain/complete", json={"model": "auto", "messages": [{"role": "user", "content": "hi"}]}).json()
    assert out["response"]["choices"][0]["message"]["content"] == "via api" and out["meta"]["owner"] == "alice"
    assert c.get("/api/brain/status").json()["accounts"][0]["usage"]["requests"] == 1
    # the OpenAI-compatible gateway Hermes uses
    key = c.app.state.assimilis.gateway.key
    h = {"authorization": f"Bearer {key}"}
    assert c.get("/brain/v1/models").status_code == 401
    assert c.get("/brain/v1/models", headers=h).status_code == 200
    resp = c.post("/brain/v1/chat/completions", headers=h, json={"model": "auto", "stream": True,
                                                                 "messages": [{"role": "user", "content": "hi"}]})
    chunks = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: {")]
    assert "".join(c_["choices"][0]["delta"].get("content", "") for c_ in chunks if c_["choices"]) == "via api"
    assert resp.text.rstrip().endswith("data: [DONE]")
    bad = c.post("/api/brain/accounts", json={"provider": "x"})
    assert bad.status_code == 400
    srv.stop()


def test_remote_clients_need_the_bearer_token():
    from server.auth import TokenAuth
    app = create_app(State())
    from starlette.testclient import TestClient as TC
    c = TC(TokenAuth(app, token="tok", require_all=True))
    assert c.get("/api/brain/status").status_code == 401
    assert c.get("/api/brain/status", headers={"authorization": "Bearer tok"}).status_code == 200
    assert c.get("/api/brain/status", headers={"x-hermes-csrf-token": "tok"}).status_code == 200  # the speech engine's header
    assert c.get("/api/brain/status", headers={"x-hermes-csrf-token": "nope"}).status_code == 401
    assert c.get("/health").status_code == 200
