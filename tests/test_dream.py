"""Memory dreaming: duplicates merge, stale 'now' facts and contradicted facts are archived (never lost), duplicate
rules merge, and a correction noted twice becomes a rule."""
import time

from starlette.testclient import TestClient

from core.memory.memory_dream import Dreamer
from core.memory.vault import Vault
from server.app import create_app
from server.state import State

DAY = 86400


def fact(v, text, owner="owner", age_days=0, tags=None):
    f = v.remember(text, owner, tags)
    facts = v.facts()
    for x in facts:
        if x["id"] == f["id"]:
            x["ts"] = int(time.time() - age_days * DAY)
    v.replace_facts(facts)
    return f["id"]


def test_dream_pass(data_dir):
    v = Vault(data_dir / "vault")
    fact(v, "Shakir prefers dark mode in every app", age_days=10)
    fact(v, "Shakir prefers dark mode in every app.", age_days=1, tags=["ui"])
    fact(v, "Server is currently down for maintenance", age_days=60)
    fact(v, "The deploy branch is main", age_days=20)
    fact(v, "The deploy branch is release", age_days=2)
    fact(v, "Fish voice is enabled for Ultron", age_days=9)
    fact(v, "Fish voice is not enabled for Ultron", age_days=3)
    fact(v, "Ben likes dark mode", owner="ben")  # someone else's fact is never merged with the owner's
    v.add_rule("Keep files under 400 lines", owner="owner", scope="engineer")
    v.add_rule("Keep every file under 400 lines", owner="ana", scope="engineer")
    v.add_rule("Keep files under 400 lines", owner="ben", scope="writer")  # other scope: stays
    v.improve("Always run the browser test before pushing")
    v.improve("Run the browser tests before you push")

    r = Dreamer(v).dream()
    texts = [f["text"] for f in v.facts()]
    assert r["merged_facts"] == 1 and texts.count("Shakir prefers dark mode in every app.") == 1
    assert r["stale"] == 1 and not any("currently down" in t for t in texts)
    assert r["contradictions"] == 2 and "The deploy branch is release" in texts and "The deploy branch is main" not in texts
    assert "Fish voice is not enabled for Ultron" in texts and "Fish voice is enabled for Ultron" not in texts
    assert "Ben likes dark mode" in texts
    rules = v.rules()
    eng = [x for x in rules if x["scope"] == "engineer"]
    assert r["merged_rules"] == 1 and len(eng) == 1 and eng[0]["owner"] == "ana, owner"
    assert r["new_rules"] == 1 and any(x["owner"] == "dream" and "browser test" in x["rule"] for x in rules)
    opinion = (v.dir / "OPINION.md").read_text()
    assert opinion.count("400 lines") == 2 and "browser test" in opinion
    archive = (v.dir / "dream" / "archive.md").read_text()
    assert "currently down" in archive and "deploy branch is main" in archive and "duplicate" in archive
    again = Dreamer(v).dream()  # a second pass finds nothing left to do
    assert (again["merged_facts"], again["stale"], again["contradictions"], again["merged_rules"], again["new_rules"]) == (0, 0, 0, 0, 0)


def test_dream_endpoint(monkeypatch):
    monkeypatch.setenv("ASSIMILIS_DREAM_HOURS", "0")  # no timer pass, so the first report is the one asked for
    with TestClient(create_app(State())) as c:
        assert c.get("/api/memory/dream").json() == {"ts": None}
        c.post("/api/memory/rules", json={"rule": "Date every report", "scope": "writer"})
        c.post("/api/memory/rules", json={"rule": "Always date the reports", "scope": "writer"})
        r = c.post("/api/memory/dream").json()
        assert r["merged_rules"] == 1 and c.get("/api/memory/dream").json()["ts"] == r["ts"]


def test_server_dreams_on_its_own_when_due():
    with TestClient(create_app(State())) as c:  # no pass yet, so one runs at start-up
        for _ in range(50):
            if c.get("/api/memory/dream").json()["ts"]:
                break
            time.sleep(0.05)
        assert c.get("/api/memory/dream").json()["ts"]
