"""Process-level cache for the Ready to Publish report (2026-09-11).

The report costs ~2 s of DB time per call on prod (391 candidates, line
states resolved per sample), and the header/sidebar count chip polls it
from every open browser. Ready to Publish and SLA At Risk share one cached
set of loaded inputs and each derive their rows from it (cheap), served for ``TTL_SECONDS`` and cleared on every publish (Handler
ruling: "clear the cache whenever an item is published"), so the chip can
never show a sample that just went out. Single-process by design: the
backend runs one uvicorn worker; a multi-worker deploy would need Redis.
"""
from __future__ import annotations

import threading
import time
from typing import Any, Callable, Optional

TTL_SECONDS = 60.0

_lock = threading.Lock()
_entries: dict[str, tuple[float, Any]] = {}
_build_lock = threading.Lock()  # single-flight: concurrent misses share one build
_generation = 0  # bumped by invalidate()


def _fresh(key: str, t: float) -> Optional[tuple[float, Any]]:
    with _lock:
        hit = _entries.get(key)
    return hit if hit is not None and t - hit[0] < TTL_SECONDS else None


def get_or_build(key: str, build: Callable[[], Any], *, now: Optional[float] = None) -> Any:
    """Return the cached value, building it when missing or older than TTL.
    Concurrent misses wait for one build. A build that a publish overtook is
    not stored, so whoever waited on it builds again from current data.
    ``build`` must not call this function: the build lock is not reentrant."""
    def clock() -> float:
        return time.monotonic() if now is None else now

    if (hit := _fresh(key, clock())) is not None:
        return hit[1]
    with _build_lock:
        t = clock()
        if (hit := _fresh(key, t)) is not None:
            return hit[1]
        with _lock:
            generation = _generation
        value = build()
        with _lock:
            if generation == _generation:
                _entries[key] = (t, value)
        return value


def invalidate() -> None:
    """Drop everything. Called after a publish (any outcome) and by tests."""
    global _generation
    with _lock:
        _generation += 1
        _entries.clear()
