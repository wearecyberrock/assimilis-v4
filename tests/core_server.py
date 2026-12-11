"""Server for tests/browser_core_voice.cjs: Assimilis with one stand-in model that answers in two sentences.
Run: ASSIMILIS_DATA=/tmp/x .venv/bin/python tests/core_server.py  (port 8793). Speech uses the real Edge voices."""
import os, sys
sys.path.insert(0, os.getcwd())
from tests.standins import Script, openai_server
from server.state import State
from server.app import create_app
import uvicorn

srv = openai_server(Script(("ok", "Good evening. All systems are online and ready.")))
st = State(base_url="http://127.0.0.1:8793")
for a in st.pool.list():
    st.pool.remove_account(a["id"])
st.pool.add_account(provider="openrouter", adapter="openai_compat", kind="api_key", tier="frontier", models=["m"],
                    base_url=srv.url + "/v1", secret={"api_key": "sk"})
uvicorn.run(create_app(st), host="127.0.0.1", port=8793, log_level="warning")
