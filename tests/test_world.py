"""World canvas API and the teaching loop: objects persist with an owner, a correction becomes a rule on disk,
and the next run's system prompt carries it."""
import json

from starlette.testclient import TestClient

from core.agent import RunResult
from core.roles import load_role
from server.app import create_app
from server.state import State


def client():
    state = State()
    return TestClient(create_app(state)), state


def test_every_kind_persists_with_an_owner_and_survives_a_restart():
    c, _ = client()
    ids = {}
    for kind in ("grid", "custom", "external", "browser", "role", "hologram", "note"):
        r = c.post("/api/world/canvas/objects", json={"kind": kind, "owner": "alice"})
        assert r.status_code == 201, (kind, r.text)
        assert r.json()["owner"] == "alice" and r.json()["id"]
        ids[kind] = r.json()["id"]
    assert c.post("/api/world/canvas/objects", json={"kind": "nope"}).status_code == 400
    # provenance is a faint line, never a wire you hand-connect
    out = c.post("/api/world/canvas/objects", json={"kind": "note", "provenance": [ids["grid"]]}).json()
    assert out["provenance"] == [ids["grid"]]
    c.post(f"/api/world/canvas/objects/{ids['note']}", json={"x": 77, "y": 88})
    c.post("/api/world/canvas/view", json={"x": 10, "y": 20, "zoom": 0.5})
    # a fresh app on the same data folder sees the same canvas
    c2, _ = client()
    doc = c2.get("/api/world/canvas").json()
    assert len(doc["objects"]) == 8 and doc["view"]["zoom"] == 0.5
    note = next(o for o in doc["objects"] if o["id"] == ids["note"])
    assert (note["x"], note["y"]) == (77, 88)
    assert c2.delete(f"/api/world/canvas/objects/{ids['note']}").json()["ok"]
    assert c2.get(f"/api/world/canvas/objects/{ids['note']}").status_code == 404


def test_a_large_grid_round_trips():
    c, _ = client()
    items = [{"id": f"v{i}", "content": f"concept {i}"} for i in range(1, 101)]
    oid = c.post("/api/world/canvas/objects", json={"kind": "grid", "props": {"items": items}}).json()["id"]
    assert len(c.get(f"/api/world/canvas/objects/{oid}").json()["props"]["items"]) == 100


def test_a_saved_rule_lands_on_disk_with_its_owner_and_reaches_the_next_run():
    c, state = client()
    oid = c.post("/api/world/canvas/objects", json={"kind": "grid", "props": {"role": "default", "items": [{"id": "v1", "content": "logo"}]}}).json()["id"]
    r = c.post(f"/api/world/teach/{oid}", json={"action": "save_rule", "text": "Never use gradients in logos", "owner": "alice"})
    assert r.status_code == 200 and r.json()["rule"]["source"] == oid
    line = json.loads((state.vault.dir / "rules.jsonl").read_text().splitlines()[-1])
    assert line["owner"] == "alice" and line["rule"] == "Never use gradients in logos" and line["source"] == oid
    prompt = state.seam.system_prompt(load_role("default"), "design a logo", "alice")
    assert "Never use gradients in logos" in prompt
    # feedback is recorded on the object itself
    assert c.get(f"/api/world/canvas/objects/{oid}").json()["feedback"][-1]["action"] == "save_rule"
    # bad input is a clear 400, not a crash
    assert c.post(f"/api/world/teach/{oid}", json={"action": "save_rule", "text": " "}).status_code == 400
    assert c.post(f"/api/world/teach/{oid}", json={"action": "explode"}).status_code == 400
    assert c.post("/api/world/teach/obj-missing", json={"action": "approve"}).status_code == 404


def test_rerun_sends_corrections_and_updates_only_the_items_the_agent_changed():
    c, state = client()
    seen = {}

    def fake_run(prompt, **kw):
        seen["prompt"], seen["kw"] = prompt, kw
        return RunResult(text='{"items": [{"id": "v2", "content": "calmer wordmark"}]}', ok=True, role="default", session_id="s", owner=kw["owner"])
    state.seam.run = fake_run
    items = [{"id": "v1", "content": "loud"}, {"id": "v2", "content": "loud too"}]
    oid = c.post("/api/world/canvas/objects", json={"kind": "grid", "props": {"items": items}}).json()["id"]
    c.post(f"/api/world/teach/{oid}", json={"action": "correct", "text": "too loud", "owner": "alice"})
    out = c.post(f"/api/world/teach/{oid}", json={"action": "rerun", "text": "calmer", "owner": "alice"}).json()
    assert out["run"]["ok"] and out["run"]["changed"] == 1
    assert "too loud" in seen["prompt"] and "calmer" in seen["prompt"] and seen["kw"]["owner"] == "alice"
    got = {i["id"]: i for i in c.get(f"/api/world/canvas/objects/{oid}").json()["props"]["items"]}
    assert got["v2"]["content"] == "calmer wordmark" and got["v2"]["status"] == "revised" and got["v1"]["content"] == "loud"


def test_holo_specs_round_trip():
    c, _ = client()
    spec = {"parts": [{"type": "sphere", "r": 1}]}
    assert c.post("/api/world/holo/specs", json={"id": "orb-1", "spec": spec}).status_code in (200, 201)
    assert any(s["id"] == "orb-1" for s in c.get("/api/world/holo/specs").json()["specs"])
    assert c.post("/api/world/holo/specs", json={"id": "../evil", "spec": spec}).status_code == 400
