"""Tiny single-flight TTL cache for dashboard aggregates.

Directory and overview screens count millions of rows. Recomputing that for every viewer on every refresh would let a
few ICT staff members load the database more than the attendance traffic itself, so each result is reused for a few
seconds and only one caller per process recomputes it while the others reuse the previous value.
"""
from __future__ import annotations

import threading
import time
from typing import Callable, TypeVar

T = TypeVar("T")
_entries: dict[str, tuple[float, object]] = {}
_locks: dict[str, threading.Lock] = {}
_guard = threading.Lock()


def cached(key: str, ttl_seconds: float, compute: Callable[[], T]) -> T:
    now = time.monotonic()
    hit = _entries.get(key)
    if hit and now - hit[0] < ttl_seconds:
        return hit[1]  # type: ignore[return-value]
    with _guard:
        lock = _locks.setdefault(key, threading.Lock())
    if not lock.acquire(blocking=False):
        if hit:
            return hit[1]  # type: ignore[return-value]  # another caller is refreshing: serve the previous value
        with lock:  # first ever computation: wait for it
            hit = _entries.get(key)
            if hit:
                return hit[1]  # type: ignore[return-value]
            lock.acquire()
    try:
        value = compute()
        _entries[key] = (time.monotonic(), value)
        return value
    finally:
        lock.release()


def clear() -> None:
    _entries.clear()
