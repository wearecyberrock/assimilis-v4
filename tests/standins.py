"""Stand-in provider servers. No real accounts exist in CI, so these speak the real wire formats."""
from __future__ import annotations

import json
import time

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

from core.brain_pool.serve import BackgroundServer


class Script:
    """A queue of canned behaviours: ('ok', text) | ('tool', name, args) | ('status', code) ; last one repeats."""

    def __init__(self, *steps):
        self.steps, self.calls = list(steps) or [("ok", "pong")], []

    def next(self, body: dict, headers) -> tuple:
        self.calls.append({"body": body, "headers": dict(headers)})
        i = min(len(self.calls) - 1, len(self.steps) - 1)
        return self.steps[i]


def openai_server(script: Script) -> BackgroundServer:
    async def chat(req: Request):
        step = script.next(await req.json(), req.headers)
        if step[0] == "status":
            return JSONResponse({"error": {"message": step[2] if len(step) > 2 else "boom"}}, step[1],
                                headers={"retry-after": "7"} if step[1] == 429 else {})
        msg = {"role": "assistant", "content": step[1]} if step[0] == "ok" else {
            "role": "assistant", "content": None, "tool_calls": [{"id": "call_1", "type": "function", "function": {
                "name": step[1], "arguments": json.dumps(step[2])}}]}
        return JSONResponse({"id": "c1", "object": "chat.completion", "created": 1, "model": "m",
                             "choices": [{"index": 0, "message": msg,
                                          "finish_reason": "stop" if step[0] == "ok" else "tool_calls"}],
                             "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}})

    return BackgroundServer(Starlette(routes=[Route("/v1/chat/completions", chat, methods=["POST"])])).start()


def ollama_server(script: Script) -> BackgroundServer:
    """Ollama serves the same /v1/chat/completions surface, plus /api/tags."""
    srv = openai_server(script)
    return srv


def codex_server(script: Script, token_script: Script | None = None) -> BackgroundServer:
    async def responses(req: Request):
        step = script.next(await req.json(), req.headers)
        if step[0] == "status":
            return JSONResponse({"error": "x"}, step[1])

        def events():
            if step[0] == "ok":
                yield {"type": "response.output_text.delta", "delta": step[1]}
            else:
                yield {"type": "response.output_item.done", "item": {
                    "type": "function_call", "call_id": "call_9", "name": step[1], "arguments": json.dumps(step[2])}}
            yield {"type": "response.completed", "response": {"usage": {"input_tokens": 11, "output_tokens": 4}}}

        return StreamingResponse((f"data: {json.dumps(e)}\n\n" for e in events()), media_type="text/event-stream")

    async def token(req: Request):
        (token_script or Script()).next(await req.json(), req.headers)
        return JSONResponse({"access_token": "NEW", "refresh_token": "R2", "expires_in": 3600})

    return BackgroundServer(Starlette(routes=[Route("/responses", responses, methods=["POST"]),
                                              Route("/token", token, methods=["POST"])])).start()


def claude_server(script: Script) -> BackgroundServer:
    async def messages(req: Request):
        step = script.next(await req.json(), req.headers)
        if step[0] == "status":
            return JSONResponse({"error": {"message": "x"}}, step[1])
        content = [{"type": "text", "text": step[1]}] if step[0] == "ok" else [
            {"type": "tool_use", "id": "tu_1", "name": step[1], "input": step[2]}]
        return JSONResponse({"content": content, "stop_reason": "end_turn" if step[0] == "ok" else "tool_use",
                             "usage": {"input_tokens": 9, "output_tokens": 3}})

    return BackgroundServer(Starlette(routes=[Route("/v1/messages", messages, methods=["POST"])])).start()


def fake_agy(path, reply: str = "agy says hi", rc: int = 0, stderr: str = "") -> str:
    """Write an executable stand-in for the `agy` CLI speaking stream-json."""
    path.write_text(f"""#!{__import__('sys').executable}
import sys, json
turn = json.loads(sys.stdin.readline())
sys.stderr.write({stderr!r})
if {rc} == 0:
    print(json.dumps({{"event": "init", "conversation_id": "c"}}))
    print(json.dumps({{"event": "step_update", "step_update": {{"step_type": "agent_response", "text_delta": {reply!r}}}}}))
    print(json.dumps({{"event": "result", "result": {{"response": {reply!r}, "usage": {{"input_tokens": 7, "output_tokens": 2}}}}}}))
sys.exit({rc})
""")
    path.chmod(0o755)
    return str(path)


def jwt(claims: dict) -> str:
    import base64
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()  # noqa: E731
    return f"{enc({'alg': 'none'})}.{enc(claims)}.sig"
