"""Job budgets. A job stops when it spends too much money, tokens, time or tool calls, or when it repeats itself
(the same tool with the same arguments N times). The reason is written to status.md as `blocked: <why>`."""
from __future__ import annotations

import json
import time
from collections import Counter
from dataclasses import asdict, dataclass, field


@dataclass
class Budget:
    max_cost: float = 1.0  # USD per job
    max_tokens: int = 400_000
    max_seconds: int = 3600
    max_tool_calls: int = 120
    loop_repeat: int = 3  # the same tool call this many times is a loop

    @classmethod
    def from_dict(cls, d: dict | None) -> "Budget":
        keys = cls.__dataclass_fields__.keys()
        return cls(**{k: v for k, v in (d or {}).items() if k in keys and v is not None})


@dataclass
class Meter:
    budget: Budget
    started: float = field(default_factory=time.monotonic)
    cost: float = 0.0
    tokens: int = 0
    tool_calls: int = 0
    seen: Counter = field(default_factory=Counter)

    def tool(self, name: str, args) -> str | None:
        self.tool_calls += 1
        sig = name + ":" + (args if isinstance(args, str) else json.dumps(args, sort_keys=True, default=str))
        self.seen[sig] += 1
        if self.seen[sig] >= self.budget.loop_repeat:
            return f"loop: {name} called {self.seen[sig]} times with the same arguments"
        if self.tool_calls > self.budget.max_tool_calls:
            return f"tool budget: {self.tool_calls} calls > {self.budget.max_tool_calls}"
        return self.check()

    def charge(self, cost: float, tokens: int) -> str | None:
        self.cost += cost
        self.tokens += tokens
        return self.check()

    def check(self) -> str | None:
        if self.cost > self.budget.max_cost:
            return f"cost budget: ${self.cost:.4f} > ${self.budget.max_cost}"
        if self.tokens > self.budget.max_tokens:
            return f"token budget: {self.tokens} > {self.budget.max_tokens}"
        if time.monotonic() - self.started > self.budget.max_seconds:
            return f"time budget: over {self.budget.max_seconds}s"
        return None

    def snapshot(self) -> dict:
        return {"cost": round(self.cost, 6), "tokens": self.tokens, "tool_calls": self.tool_calls,
                "seconds": round(time.monotonic() - self.started, 1), "budget": asdict(self.budget)}
