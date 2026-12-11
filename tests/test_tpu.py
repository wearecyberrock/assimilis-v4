"""TPU: old tool output is trimmed, repeats collapse, recent context is untouched, looping runs get one nudge, and the
gateway applies it on every call with the saving recorded in the ledger."""
import json

from starlette.testclient import TestClient

from core.tpu_mpu.slim import loop_nudge, slim
from server.app import create_app
from server.state import State
from tests.standins import Script, openai_server


def call(i, name="read_file", args='{"path": "a.txt"}'):
    return {"role": "assistant", "content": "", "tool_calls": [{"id": f"c{i}", "type": "function",
                                                                 "function": {"name": name, "arguments": args}}]}


def tool(i, text, name="read_file"):
    return {"role": "tool", "tool_call_id": f"c{i}", "name": name, "content": text}


def test_old_tool_output_trimmed_and_repeats_collapsed_recent_untouched():
    big, other = "x" * 5000, "y" * 3000
    msgs = [{"role": "user", "content": "go"}, call(1, args='{"path": "1"}'), tool(1, big), call(2, args='{"path": "2"}'),
            tool(2, big), call(3, args='{"path": "3"}'), tool(3, other)] + [{"role": "user", "content": f"m{i}"} for i in range(6)]
    s = slim(msgs, keep_recent=6, max_tool_chars=1500)
    assert len(s.messages[2]["content"]) < 1500 and "trimmed by Assimilis" in s.messages[2]["content"]
    assert s.messages[4]["content"] == "[same result as the earlier read_file call]"
    assert s.messages[-6:] == msgs[-6:] and s.saved_tokens > 2000 and s.nudge is None
    recent = msgs[:2] + [tool(1, big)]
    assert slim(recent, keep_recent=6).messages == recent  # nothing recent is touched


def test_loop_nudges_once():
    stuck = [{"role": "user", "content": "go"}]
    for i in range(3):
        stuck += [call(i), tool(i, "same thing")]
    note = loop_nudge(stuck)
    assert note and "read_file 3 times" in note
    nudged = slim(stuck).messages
    assert nudged[-1]["role"] == "system" and nudged[-1]["content"] == note
    assert loop_nudge(nudged) is None  # one nudge per loop
    failing = [{"role": "user", "content": "go"}]
    for i in range(3):
        failing += [call(i, args=json.dumps({"path": str(i)})), tool(i, f"Error: No such file or directory: {i}")]
    assert "all failed" in loop_nudge(failing)
    varied = [{"role": "user", "content": "go"}] + [x for i in range(3) for x in (call(i, args=json.dumps({"p": i})), tool(i, "ok"))]
    assert loop_nudge(varied) is None


def test_gateway_slims_every_call_and_ledger_records_saving():
    script = Script(("ok", "done"))
    srv = openai_server(script)
    st = State()
    st.pool.add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="cheap", models=["m"],
                        base_url=srv.url + "/v1", secret={"api_key": "sk"})
    with TestClient(create_app(st)) as c:
        msgs = [{"role": "user", "content": "go"}]
        for i in range(3):
            msgs += [call(i), tool(i, "z" * 4000)]
        msgs += [{"role": "user", "content": f"m{i}"} for i in range(6)]
        r = c.post("/brain/v1/chat/completions", headers={"authorization": f"Bearer {st.gateway.key}"},
                   json={"model": "auto", "messages": msgs})
        assert r.status_code == 200
    sent = script.calls[-1]["body"]["messages"]
    assert sum(len(m.get("content") or "") for m in sent) < 5000  # 12k of tool output went out as ~1.3k
    assert sent[-1]["role"] == "system" and "Loop" in sent[-1]["content"]
    row = st.ledger.rows()[-1]
    assert row["saved"] > 2500 and row["nudged"] is True
    srv.stop()
