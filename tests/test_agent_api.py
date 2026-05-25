"""
FastAPI endpoint tests for /api/agent/*.
xAI HTTP calls are mocked via unittest.mock so tests run offline.
"""
import json
import os
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock, MagicMock, patch

import pytest


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

EMPTY_CANVAS = {"cards": [], "connections": []}
USER_MSG = {"role": "user", "content": "Build a CI/CD pipeline"}
BASE_PAYLOAD = {"messages": [USER_MSG], "canvas_state": EMPTY_CANVAS}


def _collect_sse(response) -> list[dict]:
    """Read a streaming SSE response from TestClient and collect parsed events."""
    events = []
    with response as r:
        for line in r.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    return events


def _xai_chunk(content: str | None = None, tool_calls: list | None = None, finish: str | None = None):
    """Build a minimal xAI SSE chunk dict."""
    delta = {}
    if content is not None:
        delta["content"] = content
    if tool_calls:
        delta["tool_calls"] = tool_calls
    return {
        "choices": [{"delta": delta, "finish_reason": finish}]
    }


def _make_xai_mock(lines: list[str]):
    """
    Return a mock for httpx.AsyncClient that simulates xAI streaming.
    `lines` is the list of raw SSE lines the mock will yield.
    """
    async def _aiter_lines():
        for line in lines:
            yield line

    mock_response = MagicMock()
    mock_response.status_code = 200
    mock_response.aiter_lines = _aiter_lines

    mock_stream_cm = MagicMock()
    mock_stream_cm.__aenter__ = AsyncMock(return_value=mock_response)
    mock_stream_cm.__aexit__ = AsyncMock(return_value=None)

    mock_client = MagicMock()
    mock_client.stream = MagicMock(return_value=mock_stream_cm)
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)

    return mock_client


# ---------------------------------------------------------------------------
# Health check
# ---------------------------------------------------------------------------

def test_health_returns_ok(client):
    r = client.get("/api/agent/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"


# ---------------------------------------------------------------------------
# Config error (missing API key)
# ---------------------------------------------------------------------------

def test_missing_api_key_streams_config_error(client):
    with patch.dict(os.environ, {}, clear=False):
        original = os.environ.pop("XAI_API_KEY", None)
        try:
            with client.stream("POST", "/api/agent/chat", json=BASE_PAYLOAD) as r:
                events = [json.loads(l[6:]) for l in r.iter_lines() if l.startswith("data: ")]
        finally:
            if original is not None:
                os.environ["XAI_API_KEY"] = original
    assert any(e["type"] == "error" and e["code"] == "config" for e in events)


# ---------------------------------------------------------------------------
# Rate limiting
# ---------------------------------------------------------------------------

def test_rate_limit_returns_429_after_10_requests(client):
    from api.agent import _limiter
    # Exhaust the limit manually
    for _ in range(10):
        _limiter.allow("testclient")

    r = client.post("/api/agent/chat", json=BASE_PAYLOAD)
    assert r.status_code == 429


# ---------------------------------------------------------------------------
# Successful streaming — token events
# ---------------------------------------------------------------------------

def test_streams_token_events(client):
    lines = [
        f"data: {json.dumps(_xai_chunk('Hello'))}",
        f"data: {json.dumps(_xai_chunk(' world'))}",
        f"data: {json.dumps(_xai_chunk(finish='stop'))}",
        "data: [DONE]",
    ]
    mock_client = _make_xai_mock(lines)

    with patch("api.agent.httpx.AsyncClient", return_value=mock_client):
        with client.stream("POST", "/api/agent/chat", json=BASE_PAYLOAD) as r:
            events = [json.loads(l[6:]) for l in r.iter_lines() if l.startswith("data: ")]

    token_events = [e for e in events if e["type"] == "token"]
    assert len(token_events) == 2
    assert token_events[0]["delta"] == "Hello"
    assert token_events[1]["delta"] == " world"


# ---------------------------------------------------------------------------
# Tool call streaming
# ---------------------------------------------------------------------------

def test_streams_tool_call_and_result_events(client):
    tool_call_chunk = {
        "index": 0,
        "id": "call_abc",
        "type": "function",
        "function": {
            "name": "apply_canvas_ops",
            "arguments": json.dumps({"ops": [{"op": "create_card", "id": "c1", "title": "Source"}]}),
        },
    }
    lines = [
        f"data: {json.dumps(_xai_chunk(tool_calls=[tool_call_chunk]))}",
        f"data: {json.dumps(_xai_chunk(finish='tool_calls'))}",
        "data: [DONE]",
        # second iteration — model responds with done
        f"data: {json.dumps(_xai_chunk('Done!', finish='stop'))}",
        "data: [DONE]",
    ]
    mock_client = _make_xai_mock(lines)

    with patch("api.agent.httpx.AsyncClient", return_value=mock_client):
        with client.stream("POST", "/api/agent/chat", json=BASE_PAYLOAD) as r:
            events = [json.loads(l[6:]) for l in r.iter_lines() if l.startswith("data: ")]

    assert any(e["type"] == "tool_call" and e["name"] == "apply_canvas_ops" for e in events)
    assert any(e["type"] == "tool_result" for e in events)


# ---------------------------------------------------------------------------
# xAI error passthrough
# ---------------------------------------------------------------------------

def test_xai_401_streams_auth_error(client):
    mock_response = MagicMock()
    mock_response.status_code = 401

    mock_stream_cm = MagicMock()
    mock_stream_cm.__aenter__ = AsyncMock(return_value=mock_response)
    mock_stream_cm.__aexit__ = AsyncMock(return_value=None)

    mock_client = MagicMock()
    mock_client.stream = MagicMock(return_value=mock_stream_cm)
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)

    with patch("api.agent.httpx.AsyncClient", return_value=mock_client):
        with client.stream("POST", "/api/agent/chat", json=BASE_PAYLOAD) as r:
            events = [json.loads(l[6:]) for l in r.iter_lines() if l.startswith("data: ")]

    assert any(e["type"] == "error" and e["code"] == "auth" for e in events)


def test_xai_429_streams_rate_limit_error(client):
    mock_response = MagicMock()
    mock_response.status_code = 429

    mock_stream_cm = MagicMock()
    mock_stream_cm.__aenter__ = AsyncMock(return_value=mock_response)
    mock_stream_cm.__aexit__ = AsyncMock(return_value=None)

    mock_client = MagicMock()
    mock_client.stream = MagicMock(return_value=mock_stream_cm)
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)

    with patch("api.agent.httpx.AsyncClient", return_value=mock_client):
        with client.stream("POST", "/api/agent/chat", json=BASE_PAYLOAD) as r:
            events = [json.loads(l[6:]) for l in r.iter_lines() if l.startswith("data: ")]

    assert any(e["type"] == "error" and e["code"] == "rate_limit" for e in events)
