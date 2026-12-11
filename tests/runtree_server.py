"""Server for tests/browser_runtree.cjs: Assimilis with two stand-in providers (slow enough to watch the tree live).
Run: ASSIMILIS_DATA=/tmp/x .venv/bin/python tests/runtree_server.py  (port 8792)"""
import os, sys, time
sys.path.insert(0, os.getcwd())
from tests.standins import Script, openai_server
from server.state import State
from server.app import create_app
import uvicorn

class Slow(Script):
    def next(self, body, headers):
        time.sleep(1.5)
        return super().next(body, headers)

w = openai_server(Slow(("tool", "read_file", {"path": "goal.md"}), ("ok", "# Leaves\nGreen leaves fall slow,\nautumn writes in amber ink,\nthe branch lets them go.")))
c = openai_server(Slow(("ok", "pass\nThree lines, 5-7-5, about leaves.")))
st = State(base_url="http://127.0.0.1:8792")
for prov, srv in (("openrouter", w), ("openai", c)):
    if not any(a["provider"] == prov for a in st.pool.list()):
        st.pool.add_account(provider=prov, adapter="openai_compat", kind="api_key", tier="frontier", models=[prov + "-model"],
                            base_url=srv.url + "/v1", secret={"api_key": "sk"}, cost_in=3.0, cost_out=15.0)
    else:
        a = [a for a in st.pool.list() if a["provider"] == prov][0]; st.pool.update(a["id"], base_url=srv.url + "/v1")
uvicorn.run(create_app(st), host="127.0.0.1", port=8792, log_level="warning")
