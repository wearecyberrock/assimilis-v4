"""HES and the Assimilis Link: pair a device, borrow models with its token, lending rules, and revoke."""
import json

import pytest
from starlette.testclient import TestClient

from server.app import create_app
from server.state import State
from tests.standins import Script, openai_server


@pytest.fixture
def client():
    st = State()
    srv = openai_server(Script(("ok", "hello from the desktop")))
    st.pool.add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="cheap", models=["m"],
                        base_url=srv.url + "/v1", secret={"api_key": "sk"})
    with TestClient(create_app(st)) as c:
        yield c
    srv.stop()


def pair(c, name="Pixel"):
    r = c.post("/api/hes/devices", json={"name": name, "platform": "android"})
    assert r.status_code == 201
    return r.json()


def test_a_paired_phone_borrows_this_installs_models(client):
    out = pair(client)
    code, auth = out["code"], {"authorization": "Bearer " + out["code"]["token"]}
    assert set(code) == {"server_url", "fallback_url", "device_id", "token", "hmac_secret"} and code["token"].startswith("hes_")
    assert "token" not in json.dumps(client.get("/api/hes/devices").json())  # the token is shown once, never listed
    assert client.get("/assimilis-api/v1/link/info", headers=auth).json()["models"] == ["assimilis"]
    assert [m["id"] for m in client.get("/assimilis-api/v1/link/v1/models", headers=auth).json()["data"]] == ["assimilis"]
    r = client.post("/assimilis-api/v1/link/v1/chat/completions", headers=auth,
                    json={"model": "assimilis", "messages": [{"role": "user", "content": "hi"}]})
    assert r.status_code == 200 and r.json()["choices"][0]["message"]["content"] == "hello from the desktop"
    assert r.json()["assimilis"]["device"] == code["device_id"]
    s = client.post("/assimilis-api/v1/link/v1/chat/completions", headers=auth,
                    json={"stream": True, "messages": [{"role": "user", "content": "hi"}]})
    assert "data: [DONE]" in s.text and "hello from the desktop" in s.text


def test_unpaired_unlent_and_revoked_are_refused(client):
    msg = {"messages": [{"role": "user", "content": "hi"}]}
    assert client.post("/assimilis-api/v1/link/v1/chat/completions", json=msg).status_code == 401
    assert client.post("/assimilis-api/v1/link/v1/chat/completions", json=msg,
                       headers={"authorization": "Bearer hes_not_a_real_token_at_all"}).status_code == 401
    out = pair(client)
    auth = {"authorization": "Bearer " + out["code"]["token"]}
    r = client.post("/assimilis-api/v1/link/v1/chat/completions", headers=auth, json={"model": "secret-model", **msg})
    assert r.status_code == 404 and "not lent" in r.json()["error"]["message"]
    client.post("/api/hes/link", json={"lend": False})
    assert client.post("/assimilis-api/v1/link/v1/chat/completions", headers=auth, json=msg).status_code == 403
    client.post("/api/hes/link", json={"lend": True, "models": ["tier:cheap"]})
    assert client.get("/assimilis-api/v1/link/info", headers=auth).json()["models"] == ["assimilis", "tier:cheap"]
    assert client.delete("/api/hes/devices/" + out["device"]["id"]).json()["revoked"]
    assert client.get("/assimilis-api/v1/link/info", headers=auth).status_code == 401


def test_device_names_and_platforms_are_checked(client):
    assert client.post("/api/hes/devices", json={"name": "  "}).status_code == 400
    assert client.post("/api/hes/devices", json={"name": "x", "platform": "toaster"}).status_code == 400
