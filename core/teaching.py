"""The teaching loop. Approve · Pinpoint · Correct · Save Rule · Re-Run.

Every action is written down with its owner (OPINION.md / rules.jsonl / IMPROVEMENTS.md) so the next run follows it,
and Re-Run dispatches an iteration turn to Hermes that already carries every saved rule.
"""
from __future__ import annotations

import json
import re
from typing import Any, Callable

from core.canvas import Canvas
from core.memory.vault import Vault

ACTIONS = ("approve", "pinpoint", "correct", "save_rule", "rerun")


def summarize(obj: dict, pin: dict | None = None) -> str:
    p = obj["props"]
    if obj["kind"] == "grid":
        items = p.get("items", [])
        shown = items if not pin or pin.get("item") is None else [i for i in items if i.get("id") == pin["item"]]
        return "\n".join(f"- [{i.get('id')}] {str(i.get('content', ''))[:200]}" for i in shown[:40]) or "(empty grid)"
    return json.dumps({k: v for k, v in p.items() if k != "items"})[:1500]


class Teacher:
    def __init__(self, canvas: Canvas, vault: Vault, runner: Callable[..., Any] | None = None):
        self.canvas, self.vault, self.runner = canvas, vault, runner  # runner(prompt, role=, owner=) -> RunResult

    def act(self, oid: str, action: str, *, owner: str, text: str = "", pin: dict | None = None,
            scope: str | None = None) -> dict:
        obj = self.canvas.get(oid)
        if obj is None:
            raise KeyError(oid)
        if action not in ACTIONS:
            raise ValueError(f"action must be one of {ACTIONS}")
        scope = scope or obj["props"].get("role") or obj["kind"]
        out: dict[str, Any] = {"action": action, "object": oid, "owner": owner}
        if action == "approve":
            self.vault.improve(f"approved {obj['kind']} '{obj['title']}': {summarize(obj, pin)[:160]}", owner)
            self.vault.remember(f"Approved style for {obj['kind']}: {summarize(obj, pin)[:200]}", owner, ["approved", scope])
        elif action == "pinpoint":
            out["pin"] = pin or {}
        elif action == "correct":
            if not text.strip():
                raise ValueError("a correction needs text")
            self.vault.improve(f"correction on {obj['kind']} '{obj['title']}': {text}", owner)
            if pin:
                out["pin"] = pin
        elif action == "save_rule":
            if not text.strip():
                raise ValueError("a rule needs text")
            out["rule"] = self.vault.add_rule(text, owner, scope, source=oid)
        elif action == "rerun":
            out["run"] = self.rerun(obj, owner, text, pin, scope)
        self.canvas.add_feedback(oid, {"action": action, "owner": owner, "text": text, "pin": pin})
        return out

    def rerun(self, obj: dict, owner: str, text: str, pin: dict | None, scope: str) -> dict:
        if self.runner is None:
            raise RuntimeError("no agent runner attached")
        corrections = [f["text"] for f in obj["feedback"] if f["action"] == "correct" and f.get("text")][-5:]
        want_json = obj["kind"] == "grid"
        prompt = (f"Iterate on the canvas object '{obj['title']}' ({obj['kind']}).\n\nCurrent content:\n{summarize(obj, pin)}\n\n"
                  + (f"Pinpointed: {json.dumps(pin)}\n" if pin else "")
                  + ("Owner corrections so far:\n" + "\n".join(f"- {c}" for c in corrections) + "\n" if corrections else "")
                  + (f"New instruction: {text}\n" if text else "")
                  + ("\nReply with ONLY JSON: {\"items\": [{\"id\": ..., \"content\": ...}, ...]} for the items you changed."
                     if want_json else "\nReply with the improved content."))
        res = self.runner(prompt, role=obj["props"].get("role", "default"), owner=owner)
        changed = 0
        if res.ok and want_json:
            m = re.search(r"\{.*\}", res.text, re.S)
            try:
                new = {i["id"]: i for i in json.loads(m.group(0)).get("items", [])} if m else {}
            except (ValueError, KeyError, TypeError):
                new = {}
            items = obj["props"].get("items", [])
            for it in items:
                if it.get("id") in new:
                    it["content"], it["status"] = new[it["id"]].get("content", it.get("content")), "revised"
                    changed += 1
            self.canvas.update(obj["id"], props={"items": items})
        elif res.ok:
            self.canvas.update(obj["id"], props={"content": res.text})
            changed = 1
        return {"ok": res.ok, "changed": changed, "text": res.text[:2000], "error": res.error,
                "cost": res.cost, "routes": [r.get("account") for r in res.routes]}
