"""The check at the end of every stage. A Check that names a backticked command (`python _scripts/x.py ...`) runs it in
the job folder: exit 0 is pass. Otherwise a reviewer model reads the output against the stage contract and the goal,
routed to a different provider from the worker where one is available, and answers `pass` or `fail: <why>`."""
from __future__ import annotations

import re
import shlex
import subprocess
from pathlib import Path

from core.brain_pool.pool import Policy

REVIEWER = ("You are the reviewer. You did not do this work. Check the output against the stage contract and the goal. "
            "Answer with one first line, exactly `pass` or `fail: <the specific problem>`, then at most three short lines. "
            "Fail anything that claims work it shows no evidence of, or that does not do what the goal asks.")


def script_command(check: str) -> list[str] | None:
    m = re.search(r"`((?:python3?|bash|sh|node|\./_scripts/|_scripts/)[^`]*)`", check or "")
    return shlex.split(m.group(1)) if m else None


def run_script(ws: Path, cmd: list[str], timeout: int = 120) -> tuple[bool, str]:
    try:
        p = subprocess.run(cmd, cwd=ws, capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, f"check script could not run: {e}"
    tail = (p.stdout + p.stderr).strip().splitlines()[-3:]
    return p.returncode == 0, " / ".join(tail) or f"exit {p.returncode}"


def parse_verdict(text: str) -> tuple[bool, str]:
    first = next((ln.strip().strip("`*") for ln in (text or "").splitlines() if ln.strip()), "")
    low = first.lower()
    if low.startswith("pass"):
        return True, text.strip()
    if low.startswith("fail"):
        return False, first.partition(":")[2].strip() or "reviewer said fail"
    return False, f"reviewer gave no verdict: {first[:120]}"


async def review(router, *, goal: str, contract: dict, output: str, worker_provider: str | None, task: str) -> tuple[bool, str, dict]:
    msg = (f"Goal:\n{goal}\n\nStage contract:\nDo:\n{contract.get('do', '')}\nOutput:\n{contract.get('output', '')}\n"
           f"Check:\n{contract.get('check', '')}\n\nThe output to check:\n{output[:12000] or '(empty)'}")
    policy = Policy(tier="frontier", avoid_provider=worker_provider, task=f"{task}:review")  # checking needs a capable model
    resp, meta = await router.complete({"model": "auto", "max_tokens": 300,
                                        "messages": [{"role": "system", "content": REVIEWER}, {"role": "user", "content": msg}]}, policy)
    text = ((resp.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
    ok, why = parse_verdict(text)
    return ok, why, meta
