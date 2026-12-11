"""Machine readouts for the Core's frame: load, RAM, disk. Real values or nothing."""
from __future__ import annotations

import os
import shutil

from core import paths


def health() -> dict:
    out: dict = {"cpus": os.cpu_count() or 1}
    try:
        out["load"] = os.getloadavg()[0]
    except (OSError, AttributeError):
        try:
            import psutil
            out["load"] = psutil.cpu_percent(interval=0.1) / 100 * out["cpus"]
        except Exception:  # noqa: BLE001
            out["unavailable"] = True
            return out
    try:
        import psutil
        out["memory_pct"] = psutil.virtual_memory().percent
    except Exception:  # noqa: BLE001
        pass
    try:
        du = shutil.disk_usage(paths.data_dir())
        out["disk_pct"] = round(100 * du.used / du.total, 1)
    except OSError:
        pass
    return out
