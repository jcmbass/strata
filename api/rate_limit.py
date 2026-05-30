import time
import threading
from collections import defaultdict


class RateLimiter:
    """Token-bucket rate limiter keyed by IP. Not distributed — one instance per process."""

    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window = window_seconds
        self._buckets: dict[str, list[float]] = defaultdict(list)
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.time()
        cutoff = now - self.window
        with self._lock:
            self._buckets[key] = [t for t in self._buckets[key] if t > cutoff]
            if len(self._buckets[key]) >= self.limit:
                return False
            self._buckets[key].append(now)
            return True
