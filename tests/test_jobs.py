"""Jobs end to end: real Hermes -> Brain Pool gateway -> stand-in providers. One job = one folder + one run tree, every
stage ends at a check written to check.md, the reviewer runs on another provider, budgets and loops stop the job,
corrections become rules tied to their job and step, and routing learns from check verdicts."""
import json
import shutil

import pytest

import core.roles as roles
from core.agent import HermesSeam
from core.brain_pool.gateway import Gateway
from core.brain_pool.learning import RouteStats
from core.jobs import workspace
from core.jobs.runner import JobRunner
from core.memory.vault import Vault
from tests.standins import Script, openai_server


@pytest.fixture
def role_copy(tmp_path, monkeypatch):
    """A private copy of roles/ so promoted rules never touch the repository's own files."""
    d = tmp_path / "roles"
    shutil.copytree(roles.ROLES_DIR, d)
    monkeypatch.setattr(roles, "ROLES_DIR", d)
    return d


@pytest.fixture
def env(router, pool, data_dir, role_copy):
    servers = []

    def account(provider, script, **kw):
        srv = openai_server(script)
        servers.append(srv)
        pool.add_account(provider=provider, adapter="openai_compat", kind="api_key", tier="frontier", models=[provider + "-m"],
                         base_url=srv.url + "/v1", secret={"api_key": "sk"}, **kw)
        return srv

    learning = RouteStats(data_dir / "brain_pool" / "learning.json")
    router.learning = learning
    seam = HermesSeam(Gateway(router, key="k"), vault=Vault(data_dir / "vault"))
    runner = JobRunner(seam, router, learning, seam.vault)
    yield runner, account, learning
    seam.close()
    for s in servers:
        s.stop()


def nodes(job, kind):
    return [n for n in job["tree"]["nodes"].values() if n["kind"] == kind]


def test_a_job_passes_with_the_reviewer_on_another_provider(env):
    runner, account, learning = env
    account("openrouter", Script(("ok", "Here is the haiku: green leaves fall")))
    account("openai", Script(("ok", "pass\nIt is a haiku.")))
    jid = runner.start("default", "write a haiku about leaves", background=False)
    job = runner.get(jid)
    assert job["status"] == "done"
    ws = workspace.jobs_dir() / jid
    assert (ws / "AGENTS.md").exists() and (ws / "goal.md").exists() and json.loads((ws / "job.json").read_text())["role"] == "default"
    assert (ws / "stages/01_work/output/result.md").read_text().startswith("Here is the haiku")
    assert (ws / "stages/01_work/output/check.md").read_text().startswith("pass")
    w, r = nodes(job, "worker")[0], nodes(job, "reviewer")[0]
    assert w["provider"] == "openrouter" and w["account"] and w["tokens_in"] > 0 and w["verify"]["status"] == "pass"
    assert r["provider"] == "openai" and r["same_provider"] is False
    assert job["tree"]["totals"]["tokens"] > 0
    row = [x for x in learning.table("default/01_work") if x["provider"] == "openrouter"][0]
    assert row["passes"] == 1 and row["calls"] >= 1


def test_a_failed_check_gets_one_fix_then_passes(env):
    runner, account, _ = env
    # after the failed check, learned routing sends the fix to the other provider, and the review swaps with it
    account("openrouter", Script(("ok", "draft one"), ("ok", "pass")))
    account("openai", Script(("ok", "fail: no title"), ("ok", "draft two, with the title")))
    jid = runner.start("default", "write a note with a title", background=False)
    job = runner.get(jid)
    assert job["status"] == "done"
    ws_ = nodes(job, "worker")
    assert len(ws_) == 2 and [w["verify"]["status"] for w in ws_] == ["fail", "pass"]
    assert [w["provider"] for w in ws_] == ["openrouter", "openai"]


def test_two_failed_checks_block_the_job(env):
    runner, account, learning = env
    account("openrouter", Script(("ok", "bad")))
    account("openai", Script(("ok", "fail: still wrong")))
    jid = runner.start("default", "do it", background=False)
    assert runner.get(jid)["status"].startswith("blocked: 01_work failed its check twice")
    assert sum(x["fails"] for x in learning.table("default/01_work")) == 2


def test_a_tool_loop_stops_the_job(env, tmp_path):
    runner, account, _ = env
    account("openrouter", Script(("tool", "read_file", {"path": str(tmp_path / "nope.txt")})))  # the same call forever
    account("openai", Script(("ok", "pass")))
    jid = runner.start("default", "loop", budget={"loop_repeat": 3}, background=False)
    job = runner.get(jid)
    assert job["status"].startswith("blocked: loop: read_file called 3 times")
    assert sum(len(w["tools"]) for w in nodes(job, "worker")) >= 3  # the meter counts the whole job, across attempts


def test_overspending_stops_the_job(env):
    runner, account, _ = env
    account("openrouter", Script(("ok", "expensive answer")), cost_in=1_000_000.0, cost_out=1_000_000.0)
    account("openai", Script(("ok", "pass")))
    jid = runner.start("default", "spend", budget={"max_cost": 0.01}, background=False)
    assert runner.get(jid)["status"].startswith("blocked: cost budget")


def test_a_script_check_runs_in_the_job_folder(env, role_copy):
    runner, account, _ = env
    st = role_copy / "default" / "stages" / "01_work" / "CONTEXT.md"
    st.write_text(st.read_text().split("## Check")[0] + "## Check\nRun `python -c \"import sys; sys.exit(0 if open('stages/01_work/output/result.md').read().strip() else 1)\"`\n")
    account("openrouter", Script(("ok", "something")))
    jid = runner.start("default", "write something", background=False)
    job = runner.get(jid)
    assert job["status"] == "done" and nodes(job, "reviewer")[0]["label"] == "script check"


def test_the_same_correction_twice_changes_the_role_file(env, role_copy):
    runner, account, _ = env
    account("openrouter", Script(("ok", "x")))
    account("openai", Script(("ok", "pass")))
    a = runner.start("default", "one", background=False)
    b = runner.start("default", "two", background=False)
    first = runner.correct(a, "01_work", "Always put the date at the top of reports", "shakir")
    assert first["rule"]["source"] == f"{a}#01_work" and not first["promoted"]
    second = runner.correct(b, "01_work", "Put the date at the top of every report", "shakir")
    assert second["promoted"]
    text = (role_copy / "default" / "_system" / "rules.md").read_text()
    assert "date at the top" in text and a in text and b in text
    assert not runner.correct(b, "01_work", "Always put the date at the top of reports", "shakir")["promoted"]  # once only


def test_learned_routing_prefers_the_route_that_passes():
    class A:
        def __init__(self, p): self.account, self.model = {"provider": p}, "m"
    import tempfile, pathlib
    s = RouteStats(pathlib.Path(tempfile.mkdtemp()) / "l.json")
    for _ in range(3):
        s.record_verdict("t", "bad", "m", False)
        s.record_verdict("t", "good", "m", True)
    order = [a.account["provider"] for a in s.order("t", [A("bad"), A("good"), A("new")])]
    assert order == ["good", "new", "bad"]
    assert [a.account["provider"] for a in s.order(None, [A("bad"), A("good")])] == ["bad", "good"]


def test_a_run_keeps_the_provider_it_started_on(env, tmp_path):
    """Learning must never move a run to another model between its tool call and its answer."""
    runner, account, learning = env
    account("openrouter", Script(("tool", "read_file", {"path": str(tmp_path / "x.txt")}), ("ok", "done after the tool")))
    account("openai", Script(("ok", "pass")))
    learning.record_call("default/01_work", {"provider": "openrouter", "model": "openrouter-m", "cost": 0.5, "ms": 60000})
    jid = runner.start("default", "use a tool", background=False)
    job = runner.get(jid)
    assert job["status"] == "done"
    w = nodes(job, "worker")[0]
    assert w["provider"] == "openrouter" and w["output"] == "done after the tool"


def test_a_sticky_provider_is_planned_first(router, pool):
    from core.brain_pool.pool import Policy
    for p in ("openrouter", "openai"):
        pool.add_account(provider=p, adapter="openai_compat", kind="api_key", tier="frontier", models=["m"],
                         base_url="http://127.0.0.1:9/v1", secret={"api_key": "k"})
    req = {"messages": [{"role": "user", "content": "hi"}], "tools": [{"type": "function"}]}
    assert [a.account["provider"] for a in router.plan(req, Policy())][:2] == ["openrouter", "openai"]
    assert [a.account["provider"] for a in router.plan(req, Policy(stick="openai"))][:2] == ["openai", "openrouter"]


def test_a_role_can_hand_its_stages_to_a_cli_worker(env, role_copy, tmp_path, monkeypatch):
    from tests.test_workers import fake
    runner, account, learning = env
    (role_copy / "default" / "_system" / "tools.json").write_text(json.dumps({"toolsets": None, "worker": "claude_code"}))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "set")  # counts as signed in
    fake(tmp_path, monkeypatch, "claude", """
        print(json.dumps({"result": "haiku from the CLI", "is_error": False}))
    """)
    account("openai", Script(("ok", "pass")))
    jid = runner.start("default", "write a haiku", background=False)
    job = runner.get(jid)
    w, r = nodes(job, "worker")[0], nodes(job, "reviewer")[0]
    assert job["status"] == "done" and w["worker"] == "claude_code" and w["provider"] == "claude"
    assert w["output"] == "haiku from the CLI" and r["provider"] == "openai"
    assert [x for x in learning.table("default/01_work") if x["provider"] == "claude"][0]["passes"] == 1


def test_a_missing_cli_worker_falls_back_to_hermes(env, role_copy, monkeypatch, tmp_path):
    runner, account, _ = env
    (role_copy / "default" / "_system" / "tools.json").write_text(json.dumps({"toolsets": None, "worker": "codex"}))
    monkeypatch.setenv("PATH", str(tmp_path / "empty"))
    monkeypatch.setattr("core.workers.base.Path.home", lambda: tmp_path / "nohome")
    account("openrouter", Script(("ok", "hermes did it")))
    account("openai", Script(("ok", "pass")))
    job = runner.get(runner.start("default", "x", background=False))
    w = nodes(job, "worker")[0]
    assert job["status"] == "done" and "ran on Hermes instead" in w["fallback"] and w["provider"] == "openrouter"
