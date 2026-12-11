"""Antigravity (Google login). Drives the `agy` CLI in stream-json mode, the same way the donor did.

The CLI owns its own login (an isolated profile HOME per account). It is a chat brain, not a tool-calling model:
requests that carry tools skip this adapter (`supports_tools = False`); use the agy *worker* for whole jobs.
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil

from core.brain_pool.adapters.base import Adapter, AdapterContext, completion, text_of
from core.brain_pool.errors import AuthError, UpstreamError

DEFAULT_MODEL = "Gemini 4 Neon (Medium)"


def find_agy(account: dict) -> str | None:
    return (account.get("extra", {}).get("bin") or os.environ.get("AGY_BIN") or shutil.which("agy"))


def flatten(messages: list[dict]) -> str:
    system = [text_of(m.get("content")) for m in messages if m.get("role") in ("system", "developer")]
    convo = [f"{m['role'].capitalize()}: {text_of(m.get('content'))}" for m in messages
             if m.get("role") in ("user", "assistant") and text_of(m.get("content"))]
    parts = []
    if system:
        parts.append("<!-- System Instructions -->\n" + "\n\n".join(system) + "\n<!-- End System Instructions -->")
    parts.append("\n\n".join(convo))
    return "\n\n".join(parts)


def parse_events(lines: list[str]) -> tuple[str, dict]:
    deltas, final, usage = [], "", {}
    for line in lines:
        try:
            ev = json.loads(line)
        except ValueError:
            continue
        if ev.get("event") == "step_update":
            step = ev.get("step_update", {})
            if step.get("step_type") == "agent_response" and step.get("text_delta"):
                deltas.append(step["text_delta"])
        elif ev.get("event") == "result":
            res = ev.get("result", {})
            final = res.get("response", "") or ""
            u = res.get("usage", {}) if isinstance(res.get("usage"), dict) else {}
            usage = {"prompt_tokens": u.get("input_tokens", 0), "completion_tokens": u.get("output_tokens", 0)}
    return ("".join(deltas) or final), usage


class OAuthAntigravity(Adapter):
    name = "oauth_antigravity"
    supports_tools = False
    description = "Antigravity subscription through the agy CLI"

    async def complete(self, account: dict, secret: dict, request: dict, ctx: AdapterContext) -> dict:
        agy = find_agy(account)
        if not agy:
            raise UpstreamError("agy CLI not found (set AGY_BIN or account.extra.bin)")
        model = request["model"] if request["model"] not in ("auto", "default") else DEFAULT_MODEL
        env = dict(os.environ)
        home = account.get("extra", {}).get("profile_home")
        if home:
            env["HOME"] = env["USERPROFILE"] = home
        proc = await asyncio.create_subprocess_exec(
            agy, "--model", model, "--input-format", "stream-json", "--output-format", "stream-json",
            "--dangerously-skip-permissions", env=env, stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        turn = {"event": "user", "message": {"content": flatten(request["messages"])}}
        try:
            out, err = await asyncio.wait_for(proc.communicate((json.dumps(turn) + "\n").encode()), ctx.timeout)
        except asyncio.TimeoutError as e:
            proc.kill()
            raise UpstreamError("agy timed out") from e
        text, usage = parse_events(out.decode("utf-8", "replace").splitlines())
        if proc.returncode != 0 and not text:
            msg = err.decode("utf-8", "replace").strip() or f"agy exited {proc.returncode}"
            if any(w in msg.lower() for w in ("not signed in", "login", "auth", "token")):
                raise AuthError(msg)
            raise UpstreamError(msg)
        return completion(model, text, None, usage)
