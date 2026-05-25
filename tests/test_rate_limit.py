"""RateLimiter unit tests — fast, in-memory, no I/O."""
import time
from api.rate_limit import RateLimiter


def test_allows_up_to_limit():
    rl = RateLimiter(limit=3, window_seconds=60)
    assert rl.allow("ip1") is True
    assert rl.allow("ip1") is True
    assert rl.allow("ip1") is True


def test_blocks_at_limit():
    rl = RateLimiter(limit=3, window_seconds=60)
    rl.allow("ip1")
    rl.allow("ip1")
    rl.allow("ip1")
    assert rl.allow("ip1") is False


def test_different_ips_are_independent():
    rl = RateLimiter(limit=1, window_seconds=60)
    assert rl.allow("ip1") is True
    assert rl.allow("ip2") is True  # different key — not blocked
    assert rl.allow("ip1") is False  # ip1 is now blocked


def test_expired_entries_are_evicted():
    rl = RateLimiter(limit=2, window_seconds=1)
    rl.allow("ip1")
    rl.allow("ip1")
    # Force the timestamps to be old
    rl._buckets["ip1"] = [time.time() - 2]  # all expired
    assert rl.allow("ip1") is True  # should be allowed again
