"""Lazily-built singletons shared by the routers. Nothing heavy is imported until first use (cold boot < 3s)."""
from __future__ import annotations

import threading
from functools import cached_property

from core.brain_pool.gateway import Gateway
from core.brain_pool.pool import AccountPool
from core.brain_pool.router import Router
from core.memory.vault import Vault


class State:
    def __init__(self, base_url: str | None = None):
        self.base_url = base_url  # where this server listens; Hermes uses base_url/brain/v1
        self._lock = threading.Lock()

    @cached_property
    def pool(self) -> AccountPool:
        return AccountPool()

    @cached_property
    def router(self) -> Router:
        return Router(self.pool)

    @cached_property
    def gateway(self) -> Gateway:
        return Gateway(self.router)

    @cached_property
    def vault(self) -> Vault:
        return Vault()

    @cached_property
    def seam(self):
        from core.agent import HermesSeam  # imports lazily; Hermes itself loads on first run
        return HermesSeam(self.gateway, gateway_url=f"{self.base_url}/brain" if self.base_url else None, vault=self.vault)
