"""TPU: make each model call cheaper and keep runs from going round in circles. Runs in the gateway on every Hermes
request, before routing.

Slimming (only on messages older than the last `keep_recent`, so the model's working context is untouched):
  * a tool result seen before word for word is replaced by a one-line pointer;
  * a long tool result keeps its head and tail with a note of how much was cut.
Loop nudges: when the last `loop_repeat` tool calls are the same tool with the same arguments, or the last
`loop_repeat` tool results all failed, a short system note asks the model to change approach. One nudge per loop.

Settings live under `tpu:` in data/brain_pool.yaml (see core/brain_pool/config.py DEFAULT)."""
from __future__ import annotations

import json
from dataclasses import dataclass, field

_ERROR_HINTS = ("error", "traceback", "exception", "failed", "not found", "permission denied", "no such file")


@dataclass
class Slimmed:
    messages: list[dict]
    saved_chars: int = 0
    nudge: str | None = None
    notes: list[str] = field(default_factory=list)

    @property
    def saved_tokens(self) -> int:
        return self.saved_chars // 4  # the usual ~4 characters per token


def _text(m: dict) -> str | None:
    return m.get("content") if isinstance(m.get("content"), str) else None


def slim(messages: list[dict], keep_recent: int = 6, max_tool_chars: int = 1500, loop_repeat: int = 3) -> Slimmed:
    out, saved, seen = [], 0, {}
    cut_before = max(0, len(messages) - keep_recent)
    for i, m in enumerate(messages):
        t = _text(m)
        if m.get("role") != "tool" or t is None or i >= cut_before:
            out.append(m)
            continue
        if t in seen and len(t) > 200:
            short = f"[same result as the earlier {seen[t]} call]"
            saved += len(t) - len(short)
            out.append({**m, "content": short})
            continue
        seen.setdefault(t, m.get("name") or "tool")
        if len(t) > max_tool_chars:
            head, tail = t[: max_tool_chars * 2 // 3], t[-max_tool_chars // 4:]
            short = f"{head}\n…[{len(t) - len(head) - len(tail)} characters trimmed by Assimilis]…\n{tail}"
            saved += len(t) - len(short)
            out.append({**m, "content": short})
        else:
            out.append(m)
    res = Slimmed(out, saved)
    res.nudge = loop_nudge(messages, loop_repeat)
    if res.nudge:
        res.messages = out + [{"role": "system", "content": res.nudge}]
    return res


def _calls(messages: list[dict]) -> list[tuple[str, str]]:
    calls = []
    for m in messages:
        for c in m.get("tool_calls") or []:
            f = c.get("function") or {}
            try:
                args = json.dumps(json.loads(f.get("arguments") or "{}"), sort_keys=True)
            except (TypeError, ValueError):
                args = str(f.get("arguments"))
            calls.append((f.get("name") or "?", args))
    return calls


def loop_nudge(messages: list[dict], repeat: int = 3) -> str | None:
    """A recovery note when the run is stuck, else None. Not repeated once a nudge for the same loop was given."""
    if any(m.get("role") == "system" and str(m.get("content", "")).startswith("[Assimilis] Loop") for m in messages[-4:]):
        return None
    calls = _calls(messages)
    if len(calls) >= repeat and len(set(calls[-repeat:])) == 1:
        name = calls[-1][0]
        return (f"[Assimilis] Loop: you called {name} {repeat} times in a row with the same arguments and got the same "
                "kind of result. Do not call it again with those arguments. Say what you learned, then try a different "
                "tool or different arguments, or answer with what you have.")
    results = [_text(m) or "" for m in messages if m.get("role") == "tool"][-repeat:]
    if len(results) >= repeat and all(any(h in r[:400].lower() for h in _ERROR_HINTS) for r in results):
        return (f"[Assimilis] Loop: the last {repeat} tool calls all failed. Stop retrying the same way. Read the error, "
                "check your assumption (path, name, permission), and change approach; if you cannot, say what blocks you.")
    return None
