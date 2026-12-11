"""Run a job: one role, one goal, one folder, one live run tree.

For each stage (stages/NN_*/CONTEXT.md) in order:
  1. a worker node runs Hermes (or the role's CLI worker, e.g. Claude Code) in the job folder with only that stage's
     contract and inputs;
  2. its tool calls, account, tokens and cost land on the node; `delegate*` tool calls become subagent nodes;
  3. the stage's Check runs (a script, or a reviewer on another provider) and writes check.md;
  4. a fail gets one retry with the reviewer's reason; a second fail stops the job as `blocked`.
The budget is checked on every tool call and after every model run; a loop or overspend interrupts Hermes and stops.
Every check verdict feeds learned routing for that task (role/stage)."""
from __future__ import annotations

import asyncio
import re
import threading
from pathlib import Path
from types import SimpleNamespace

from core import paths, workers
from core.agent import interrupt
from core.jobs import verify, workspace
from core.jobs.budget import Budget, Meter
from core.jobs.tree import RunTree
from core.roles import append_rule, load_role, parse_contract

RETRIES = 1  # one fix attempt per failed check, then blocked
CLI_VENDOR = {"claude_code": "claude", "codex": "codex", "antigravity": "antigravity"}


class JobStopped(Exception):
    pass


class JobRunner:
    def __init__(self, seam, router, learning, vault):
        self.seam, self.router, self.learning, self.vault = seam, router, learning, vault
        self.live: dict[str, dict] = {}  # job id -> {tree, meter, control, thread}
        self._lock = threading.Lock()

    # ---------- public ----------
    def start(self, role: str, goal: str, *, owner: str | None = None, budget: dict | None = None,
              background: bool = True) -> str:
        load_role(role)  # fail fast on a bad role
        ws = workspace.create(role, goal, meta={"owner": owner or paths.default_owner(), "budget": budget or {}})
        job = {"id": ws.name, "ws": ws, "role": role, "goal": goal, "owner": owner or paths.default_owner(),
               "tree": RunTree(ws / "tree.json"), "meter": Meter(Budget.from_dict(budget)), "control": {}, "stop": None}
        with self._lock:
            self.live[job["id"]] = job
        if background:
            job["thread"] = threading.Thread(target=self._run, args=(job,), name=f"job-{job['id']}", daemon=True)
            job["thread"].start()
        else:
            self._run(job)
        return job["id"]

    def stop(self, job_id: str, reason: str = "stopped by the owner") -> bool:
        job = self.live.get(job_id)
        if not job:
            return False
        job["stop"] = reason
        interrupt(job["control"], reason)
        workers.stop(job_id, reason)
        return True

    def get(self, job_id: str) -> dict | None:
        job = self.live.get(job_id)
        ws = workspace.jobs_dir() / job_id
        if job is None and not (ws / "goal.md").exists():
            return None
        tree = job["tree"] if job else RunTree(ws / "tree.json")
        return {"id": job_id, "status": workspace.status(ws), "goal": (ws / "goal.md").read_text("utf-8"),
                "tree": tree.to_dict(), "meter": job["meter"].snapshot() if job else None, "folder": str(ws)}

    def correct(self, job_id: str, step: str, text: str, owner: str | None = None) -> dict:
        """A correction becomes a rule tied to its job and step. The same correction a second time is written into the
        role's own _system/rules.md ("when you fix the same thing twice, change the file that caused it")."""
        ws = workspace.jobs_dir() / job_id
        if not (ws / "goal.md").exists():
            raise KeyError(job_id)
        role = self.live[job_id]["role"] if job_id in self.live else workspace.meta(ws).get("role", "default")
        owner = owner or paths.default_owner()
        source = f"{job_id}#{step}"
        earlier = [r for r in self.vault.rules(role) if _similar(r["rule"], text)]
        rule = self.vault.add_rule(text, owner, role, source=source)
        already = load_role(role)["rules"]
        written = [re.sub(r"_\(.*?\)_\s*$", "", line) for line in already.splitlines()]  # drop the "(from …)" note
        promoted = bool(earlier) and not any(_similar(line, text) for line in written)
        if promoted:
            append_rule(role, text, f"{earlier[0].get('source')} and {source}", owner)
        return {"rule": rule, "promoted": promoted, "role": role}

    # ---------- the loop ----------
    def _run(self, job: dict) -> None:
        ws, tree = job["ws"], job["tree"]
        spec = load_role(job["role"])
        root = tree.add("job", job["goal"][:80], role=job["role"], owner=job["owner"], folder=str(ws))
        workspace.set_status(ws, "in progress")
        stages = spec["stages"] or [{"name": "01_work", "input": "goal.md", "do": job["goal"], "output": "`output/result.md`",
                                     "check": "A reviewer model reads the output against the goal.", "title": "work"}]
        try:
            for st in stages:
                self._stage(job, spec, st, root)
            tree.update(root, status="done")
            workspace.set_status(ws, "done", f"{len(stages)} stage(s) passed their checks.")
        except JobStopped as e:
            tree.update(root, status="blocked", reason=str(e))
            workspace.set_status(ws, f"blocked: {e}")
        except Exception as e:  # noqa: BLE001 - a crash is a blocked job with the reason on disk, never a dead thread
            tree.update(root, status="failed", reason=f"{type(e).__name__}: {e}")
            workspace.set_status(ws, f"blocked: crashed ({type(e).__name__}: {e})")
        tree.update(root, meter=job["meter"].snapshot(), totals=tree.totals())

    def _stage(self, job: dict, spec: dict, st: dict, root: str) -> None:
        ws, tree = job["ws"], job["tree"]
        sdir = ws / "stages" / st["name"] if (ws / "stages" / st["name"]).is_dir() else ws
        (sdir / "output").mkdir(parents=True, exist_ok=True)
        task = f"{job['role']}/{st['name']}"
        snode = tree.add("stage", st["name"], root, task=task, contract={k: st.get(k, "") for k in ("input", "do", "output", "check")})
        why = ""
        for attempt in range(RETRIES + 1):
            self._guard(job)
            out_file, worker = self._work(job, spec, st, sdir, snode, task, attempt, why)
            ok, why, by = self._check(job, st, sdir, out_file, worker, snode, task)
            workspace.write_check(sdir, ok, why, by)
            tree.update(worker, verify={"status": "pass" if ok else "fail", "why": why[:400], "by": by})
            if worker and tree.nodes[worker].get("provider"):
                self.learning.record_verdict(task, tree.nodes[worker]["provider"], tree.nodes[worker].get("model", ""), ok)
            if ok:
                tree.update(snode, status="done", verify={"status": "pass", "by": by}, output=str(out_file.relative_to(ws)))
                return
        tree.update(snode, status="blocked", verify={"status": "fail", "why": why[:400]})
        raise JobStopped(f"{st['name']} failed its check twice: {why[:200]}")

    def _work(self, job, spec, st, sdir: Path, snode: str, task: str, attempt: int, why: str) -> tuple[Path, str]:
        tree, meter, ws = job["tree"], job["meter"], job["ws"]
        out_file = workspace.output_path(sdir, st)
        rel_out = out_file.relative_to(ws)
        prompt = (f"Job folder: {ws}\nYou are on stage {st['name']}. Read only what this stage's Input lists.\n\n"
                  f"## Input\n{st.get('input', '')}\n\n## Do\n{st.get('do', '')}\n\n## Output\nWrite your result to `{rel_out}`.\n"
                  f"\nGoal:\n{job['goal']}\n")
        prev = _previous_output(ws, st["name"])
        if prev:
            prompt += f"\nThe previous stage's output ({prev.relative_to(ws)}):\n{prev.read_text('utf-8')[:6000]}\n"
        if attempt:
            prompt += f"\nYour last attempt failed its check: {why}\nFix only that.\n"
        worker = tree.add("worker", f"{st['name']} · attempt {attempt + 1}", snode, task=task)
        subs: dict[str, str] = {}

        def on_start(call_id, name, args):
            tree.tool(worker, call_id, name, args)
            if str(name).startswith("delegate"):
                goal = args.get("goal") if isinstance(args, dict) else str(args)
                subs[call_id] = tree.add("subagent", str(goal or name)[:80], worker, task=task)
            reason = job["stop"] or meter.tool(name, args)
            if reason:
                job["stop"] = reason
                interrupt(job["control"], reason)

        def on_done(call_id, name, args, result):
            tree.tool_done(worker, call_id, result)
            if call_id in subs:
                tree.update(subs.pop(call_id), status="done", output=str(result)[:400])

        res = self._cli_work(job, spec, prompt, worker) if spec["tools"].get("worker") else None
        if res is None:  # Hermes on the Brain Pool: the default, and the fallback when a CLI worker cannot run here
            job["control"] = {}
            res = self.seam.run(prompt, role=job["role"], owner=job["owner"], cwd=str(ws), control=job["control"],
                                policy_extra={"task": task},
                                callbacks={"tool_start_callback": on_start, "tool_complete_callback": on_done})
            tree.absorb_routes(worker, res.routes)
        for sid in subs.values():
            tree.update(sid, status="stopped")
        if not out_file.exists() and res.text:
            out_file.parent.mkdir(parents=True, exist_ok=True)
            out_file.write_text(res.text, "utf-8")  # the model answered without writing the file: keep its answer
        n = tree.nodes[worker]
        tree.update(worker, status="done" if res.ok else "failed", output=(res.text or res.error or "")[:2000])
        reason = job["stop"] or meter.charge(n["cost"], n["tokens_in"] + n["tokens_out"])
        if reason:
            tree.update(worker, status="stopped", reason=reason)
            raise JobStopped(reason)
        return out_file, worker

    def _cli_work(self, job: dict, spec: dict, prompt: str, worker: str):
        """Run the stage on the role's CLI worker (roles/<role>/_system/tools.json "worker"). None means fall back to
        Hermes; the reason is kept on the node."""
        tree, meter, cli = job["tree"], job["meter"], spec["tools"]["worker"]
        prompt += "\nWrite files only inside the job folder.\n"

        def note(kind, data):
            if kind != "tool":
                return
            tree.tool(worker, f"t{len(tree.nodes[worker]['tools'])}", data["name"], data.get("args"))
            reason = job["stop"] or meter.tool(data["name"], data.get("args"))
            if reason:
                job["stop"] = reason
                workers.stop(job["id"], reason)

        try:
            r = workers.run(cli, prompt, workdir=str(job["ws"]), model=spec["tools"].get("worker_model", ""), note=note,
                            key=job["id"])
        except workers.WorkerUnavailable as e:
            tree.update(worker, fallback=f"{e} - ran on Hermes instead")
            return None
        except RuntimeError as e:
            r = workers.WorkerResult("", cli, "", ok=False, error=str(e))
        # provider = the vendor's Brain Pool name, so the reviewer avoids the same vendor and learning stays comparable
        tree.update(worker, worker=cli, provider=CLI_VENDOR.get(cli, cli), model=r.model, account="cli (your own plan)", ms=r.ms)
        return SimpleNamespace(text=r.text, ok=r.ok and bool(r.text), error=r.error or (None if r.text else "empty answer"),
                               routes=[])

    def _check(self, job, st, sdir: Path, out_file: Path, worker: str, snode: str, task: str) -> tuple[bool, str, str]:
        ws, tree = job["ws"], job["tree"]
        cmd = verify.script_command(st.get("check", ""))
        rnode = tree.add("reviewer", "script check" if cmd else "review", snode, task=f"{task}:review")
        if cmd:
            ok, why = verify.run_script(ws, cmd)
            tree.update(rnode, status="done", output=why, verify={"status": "pass" if ok else "fail", "why": why})
            return ok, why, "script: " + " ".join(cmd)
        output = out_file.read_text("utf-8") if out_file.exists() else ""
        worker_provider = tree.nodes[worker].get("provider")
        try:
            ok, why, meta = asyncio.run(verify.review(self.router, goal=job["goal"], contract=st, output=output,
                                                      worker_provider=worker_provider, task=task))
        except Exception as e:  # noqa: BLE001 - no reviewer reachable is a failed check, never a silent pass
            tree.update(rnode, status="failed", output=str(e)[:400])
            return False, f"no reviewer available: {e}", "nobody"
        tree.absorb_routes(rnode, [meta])
        same = meta.get("provider") == worker_provider
        tree.update(rnode, status="done", output=why[:400], verify={"status": "pass" if ok else "fail", "why": why[:400]},
                    same_provider=same)
        job["meter"].charge(meta.get("cost", 0.0), meta.get("tokens_in", 0) + meta.get("tokens_out", 0))
        return ok, why, f"{meta.get('provider')}:{meta.get('model')}" + (" (same provider: no other available)" if same else "")

    def _guard(self, job: dict) -> None:
        reason = job["stop"] or job["meter"].check()
        if reason:
            raise JobStopped(reason)


def _previous_output(ws: Path, stage: str) -> Path | None:
    names = sorted(p.name for p in (ws / "stages").glob("[0-9][0-9]_*")) if (ws / "stages").is_dir() else []
    if stage not in names or names.index(stage) == 0:
        return None
    prev = ws / "stages" / names[names.index(stage) - 1]
    ctx = prev / "CONTEXT.md"
    p = workspace.output_path(prev, parse_contract(ctx.read_text("utf-8")) if ctx.exists() else {})
    return p if p.exists() else None


_FILLER = {"the", "and", "for", "with", "always", "every", "all", "any", "each", "you", "your", "that", "this",
           "must", "should", "please", "never", "don", "not"}


def _words(s: str) -> set[str]:
    """Content words, plurals folded, so "Put the date on every report" matches "Always date the reports"."""
    out = set()
    for w in re.findall(r"[a-z0-9]+", s.lower()):
        if len(w) > 2 and w not in _FILLER:
            out.add(w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith("ss") else w)
    return out


def _similar(a: str, b: str) -> bool:
    wa, wb = _words(a), _words(b)
    return bool(wa and wb) and len(wa & wb) / len(wa | wb) >= 0.6
