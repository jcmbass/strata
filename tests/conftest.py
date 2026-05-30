import os
import pytest
from starlette.testclient import TestClient

# Ensure XAI_API_KEY is set for tests that need it
os.environ.setdefault("XAI_API_KEY", "test-key-fake")


@pytest.fixture()
def client():
    """Synchronous ASGI test client for the FastAPI app."""
    from api.agent import app
    with TestClient(app, raise_server_exceptions=True) as c:
        yield c


@pytest.fixture(autouse=True)
def reset_rate_limiter():
    """Reset the global rate limiter between tests to avoid bleed-over."""
    from api.agent import _limiter
    _limiter._buckets.clear()
    yield
    _limiter._buckets.clear()
