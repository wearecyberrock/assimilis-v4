"""Lazily-built singletons shared by the routers. Nothing heavy is imported until first use (cold boot < 3s)."""
from __future__ import annotations

import threading
from functools import cached_property

from core.brain_pool.gateway import Gateway
from core.brain_pool.pool import AccountPool
from core.brain_pool.router import Router
from core.canvas import Canvas
from core.memory.promises import Promises
from core.memory.vault import Vault
from core.teaching import Teacher
from core.tpu_mpu.ledger import Ledger


class State:
    def __init__(self, base_url: str | None = None):
        self.base_url = base_url  # where this server listens; Hermes uses base_url/brain/v1
        self._lock = threading.Lock()
        self.background: list = []  # coroutine functions routers want running while the server is up (see app lifespan)

    @cached_property
    def pool(self) -> AccountPool:
        return AccountPool()

    @cached_property
    def ledger(self) -> Ledger:
        return Ledger()

    @cached_property
    def router(self) -> Router:
        r = Router(self.pool)
        r.learning = self.learning
        r.listeners.append(lambda rec: self.ledger.record(rec) if rec.get("ok") else None)
        return r

    @cached_property
    def learning(self):
        from core.brain_pool.learning import RouteStats
        from core import paths
        return RouteStats(paths.sub("brain_pool") / "learning.json")

    @cached_property
    def jobs(self):
        from core.jobs.runner import JobRunner
        return JobRunner(self.seam, self.router, self.learning, self.vault)

    @cached_property
    def gateway(self) -> Gateway:
        return Gateway(self.router)

    @cached_property
    def team(self):
        from core.team.members import Team
        return Team()

    @cached_property
    def vault(self) -> Vault:
        return Vault()

    @cached_property
    def seam(self):
        from core.agent import HermesSeam  # imports lazily; Hermes itself loads on first run
        return HermesSeam(self.gateway, gateway_url=f"{self.base_url}/brain" if self.base_url else None, vault=self.vault)

    @cached_property
    def promises(self) -> Promises:
        return Promises()

    @cached_property
    def canvas(self) -> Canvas:
        return Canvas()

    @cached_property
    def teacher(self) -> Teacher:
        return Teacher(self.canvas, self.vault, runner=lambda prompt, **kw: self.seam.run(prompt, **kw))

    @cached_property
    def browser(self):
        from core.hands.browser import Browser
        return Browser()

    @cached_property
    def forge(self):
        from core.forge import Forge
        return Forge(self)

    @cached_property
    def companion(self):
        from core.companion import CompanionHub
        return CompanionHub(self)

    @cached_property
    def mcp_tools(self):
        from core.mcp_tools import ToolRegistry
        reg = ToolRegistry(self)
        self.__dict__["mcp_tools"] = reg  # make available before forge.mount_existing() touches state.mcp_tools
        self.forge.mount_existing()
        return reg

