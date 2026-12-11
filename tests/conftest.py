import pytest

from core.brain_pool.pool import AccountPool
from core.brain_pool.router import Router
from core.brain_pool import config as bp_config


@pytest.fixture(autouse=True)
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("ASSIMILIS_DATA", str(tmp_path / "data"))
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "data" / "hermes"))
    return tmp_path / "data"


class Clock:
    def __init__(self):
        self.t = 1_000_000.0

    def __call__(self):
        return self.t


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def pool(data_dir, clock):
    return AccountPool(data_dir / "brain_pool", now=clock)


@pytest.fixture
def router(pool):
    return Router(pool, bp_config.load())
