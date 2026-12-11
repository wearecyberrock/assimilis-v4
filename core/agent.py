"""The ONLY place Assimilis talks to Hermes.

Hermes (vendor/hermes-agent, a clean pinned submodule, never edited) is the engine. We extend it through its public
hooks only: its `custom` model provider (pointed at the Brain Pool gateway), its system-prompt and toolset
parameters, and its callbacks. Assimilis owns the identity (roles), the memory (vault) and the model routing.
"""
from __future__ import annotations

import asyncio
import os
import sys
import threading
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from core import paths
from core.brain_pool.gateway import Gateway
from core.brain_pool.pool import Policy
from core.brain_pool.serve import BackgroundServer
from core.memory.vault import Vault
from core.roles import load_role

HERMES_DIR = paths.ROOT / "vendor" / "hermes-agent"
_hermes_lock = threading.Lock()


def _import_hermes():
    """Point Hermes at our data folder BEFORE importing it, then import its agent class."""
    with _hermes_lock:
        os.environ.setdefault("HERMES_HOME", str(paths.sub("hermes")))
        if str(HERMES_DIR) not in sys.path and HERMES_DIR.exists():
            sys.path.append(str(HERMES_DIR))
        from run_agent import AIAgent  # noqa: PLC0415 - deliberately lazy: keeps cold boot fast
        return AIAgent


def interrupt(control: dict, reason: str) -> bool:
    """Stop a running Hermes turn through Hermes's own hard-interrupt hook. Safe to call before the agent exists."""
    control["stop"] = reason
    agent = control.get("agent")
    if agent is None:
        return False
    try:
        from agent.interrupt_compat import request_hard_interrupt
        return bool(request_hard_interrupt(agent, reason))
    except Exception:  # noqa: BLE001 - an older Hermes: fall back to its interrupt flag
        agent._interrupt_requested = True
        return True


@dataclass
class RunResult:
    text: str
    ok: bool
    role: str
    session_id: str
    owner: str
    routes: list[dict] = field(default_factory=list)  # which account answered each model call
    messages: list[dict] = field(default_factory=list)
    error: str | None = None

    @property
    def cost(self) -> float:
        return sum(r.get("cost", 0.0) for r in self.routes)


class HermesSeam:
    def __init__(self, gateway: Gateway, gateway_url: str | None = None, vault: Vault | None = None):
        self.gateway, self.vault = gateway, vault or Vault()
        self._own_server: BackgroundServer | None = None
        self.gateway_url = gateway_url

    def ensure_gateway(self) -> str:
        """Base URL (ending /v1) of the gateway Hermes should use. Starts a private one if none was given."""
        if not self.gateway_url:
            self._own_server = BackgroundServer(self.gateway.app()).start()
            self.gateway_url = self._own_server.url
        return self.gateway_url.rstrip("/") + "/v1"

    def system_prompt(self, role: dict, query: str, owner: str, recall_k: int = 5) -> str:
        parts = [role["role"]]
        if role["opinion"]:
            parts.append("## Taste\n" + role["opinion"])
        rules = [r["rule"] for r in self.vault.rules(role["name"])]
        if role["rules"] or rules:
            parts.append("## Rules\n" + "\n".join(filter(None, [role["rules"]] + [f"- {r}" for r in rules])))
        facts = self.vault.recall(query, recall_k, requester=owner)
        if facts:
            parts.append("## Relevant memory\n" + "\n".join(f"- {f['text']}" for f in facts))
        return "\n\n".join(parts)

    def run(self, prompt: str, *, role: str = "default", policy: Policy | None = None, owner: str | None = None,
            toolsets: list[str] | None = None, model: str = "auto", session_id: str | None = None,
            cwd: str | None = None, max_iterations: int = 30, history: list[dict] | None = None,
            on_event: Callable[[str, dict], None] | None = None,
            callbacks: dict[str, Callable[..., Any]] | None = None, control: dict | None = None,
            policy_extra: dict | None = None) -> RunResult:
        owner = owner or paths.default_owner()
        spec = load_role(role)
        policy = policy or Policy(requester=owner)
        if policy.requester is None:
            policy.requester = owner
        for k, v in (policy_extra or {}).items():  # e.g. task / avoid_provider from the job runner
            setattr(policy, k, v)
        if policy.tier is None and spec.get("tier"):
            policy.tier = spec["tier"]
        token = self.gateway.register_run(policy)
        base = self.ensure_gateway()
        sid = session_id or f"asm-{uuid.uuid4().hex[:10]}"
        AIAgent = _import_hermes()
        kwargs: dict[str, Any] = {}
        if cwd:
            kwargs["cwd"] = cwd
        try:
            agent = AIAgent(base_url=base, api_key=f"{self.gateway.key}.{token}", provider="custom", model=model,
                            quiet_mode=True, skip_context_files=True, platform="api_server", session_id=sid,
                            ephemeral_system_prompt=self.system_prompt(spec, prompt, owner),
                            enabled_toolsets=toolsets if toolsets is not None else spec["toolsets"],
                            max_iterations=max_iterations, event_callback=on_event,
                            **(callbacks or {}), **kwargs)
            if control is not None:
                control["agent"] = agent  # lets the caller interrupt (see interrupt())
                if control.get("stop"):
                    interrupt(control, control["stop"])
            out = agent.run_conversation(prompt, conversation_history=history) if history else agent.run_conversation(prompt)
            text = (out.get("final_response") if isinstance(out, dict) else str(out)) or ""
            failed = bool(isinstance(out, dict) and out.get("failed"))
            return RunResult(text=text, ok=bool(text) and not failed, role=role, session_id=sid, owner=owner,
                             routes=self.gateway.run_meta.get(token, []),
                             messages=(out.get("messages", []) if isinstance(out, dict) else []),
                             error=None if text and not failed else (text or "empty response"))
        except Exception as e:  # noqa: BLE001
            return RunResult(text="", ok=False, role=role, session_id=sid, owner=owner,
                             routes=self.gateway.run_meta.get(token, []), error=f"{type(e).__name__}: {e}")
        finally:
            routes = self.gateway.finish_run(token)

    async def arun(self, prompt: str, **kw: Any) -> RunResult:
        return await asyncio.to_thread(self.run, prompt, **kw)

    def close(self) -> None:
        if self._own_server:
            self._own_server.stop()
