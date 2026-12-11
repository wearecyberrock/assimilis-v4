"""Team: members, private vs shared accounts, and a ledger that bills each call to the member who asked."""
import concurrent.futures as cf

import pytest
from starlette.testclient import TestClient

from server.app import create_app
from server.state import State
from tests.standins import Script, openai_server


@pytest.fixture
def team():
    st = State()
    sa, sb = Script(("ok", "answer for ana")), Script(("ok", "answer for ben"))
    a, b = openai_server(sa), openai_server(sb)
    a.script, b.script = sa, sb  # the tests count each account's real calls
    with TestClient(create_app(st)) as c:
        for mid in ("ana", "ben"):
            assert c.post("/api/team/members", json={"id": mid}).status_code == 201
        for mid, srv in (("ana", a), ("ben", b)):
            st.pool.add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="cheap", models=["m"],
                                owner=mid, visibility="private", base_url=srv.url + "/v1", secret={"api_key": "sk"},
                                cost_in=3.0, cost_out=15.0)
        yield c, st, a, b
    a.stop(); b.stop()


def test_members(team):
    c, st, *_ = team
    ids = [m["id"] for m in c.get("/api/team/members").json()["members"]]
    assert ids == ["owner", "ana", "ben"]
    assert c.post("/api/team/members", json={"id": "ana"}).status_code == 400
    assert c.post("/api/team/members", json={"id": "Bad Name!"}).status_code == 400
    assert c.delete("/api/team/members/owner").status_code == 400
    ana = next(m for m in c.get("/api/team/members").json()["members"] if m["id"] == "ana")
    assert [x["visibility"] for x in ana["accounts"]] == ["private"]
    assert c.post("/api/hermes/run", json={"prompt": "hi", "owner": "nobody", "stream": False}).status_code == 400


def test_parallel_members_on_their_own_accounts_billed_correctly(team):
    c, st, a, b = team
    with cf.ThreadPoolExecutor(2) as ex:
        runs = list(ex.map(lambda m: c.post("/api/hermes/run", json={"prompt": "status", "owner": m, "stream": False}).json(),
                           ["ana", "ben"]))
    assert [r["text"] for r in runs] == ["answer for ana", "answer for ben"]  # each on their own private account
    led = c.get("/api/team/ledger", params={"by": "member"}).json()
    per_call = round((10 * 3.0 + 5 * 15.0) / 1e6, 6)
    assert led["groups"]["ana"]["calls"] == len(a.script.calls) >= 1 and led["groups"]["ben"]["calls"] == len(b.script.calls) >= 1
    assert led["groups"]["ana"]["cost"] == pytest.approx(per_call * led["groups"]["ana"]["calls"])
    assert led["groups"]["ben"]["cost"] == pytest.approx(per_call * led["groups"]["ben"]["calls"])
    accounts = {x["owner"]: x["id"] for x in st.pool.list()}
    by_acc = c.get("/api/team/ledger", params={"by": "account"}).json()["groups"]
    assert by_acc[accounts["ana"]]["calls"] == led["groups"]["ana"]["calls"]
    rs = c.get("/api/team/runs").json()["runs"]
    assert {r["member"] for r in rs} == {"ana", "ben"} and all(len(r["accounts"]) == 1 for r in rs)
    assert len({r["run"] for r in rs}) == 2


def test_private_account_is_not_used_for_another_member_but_shared_is(team):
    c, st, a, b = team
    r = c.post("/api/hermes/run", json={"prompt": "x", "owner": "owner", "stream": False})
    assert r.status_code == 502  # the owner has no account and ana's and ben's are private
    ana = next(x for x in st.pool.list() if x["owner"] == "ana")
    st.pool.update(ana["id"], visibility="shared")
    r = c.post("/api/hermes/run", json={"prompt": "x", "owner": "owner", "stream": False}).json()
    assert r["text"] == "answer for ana"
    led = c.get("/api/team/ledger", params={"by": "member"}).json()["groups"]
    assert "owner" in led and "ana" not in led  # ana's shared account, billed to the member who used it
