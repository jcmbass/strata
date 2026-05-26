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

def test_fallback_parser_executes_ops_from_json_text(client):
    """Model outputs ops as raw JSON text → fallback synthesizes tool_call event."""
    ops_json = json.dumps({
        "ops": [
            {"op": "create_card", "id": "s1-1", "title": "Source", "x": 80, "y": 200},
            {"op": "create_card", "id": "s1-2", "title": "Deploy", "x": 340, "y": 200},
            {"op": "connect_cards", "from_id": "s1-1", "to_id": "s1-2"},
        ]
    })
    # Model responds with plain JSON text, zero tool_calls in delta
    lines = [
        f"data: {json.dumps(_xai_chunk(ops_json))}",
        f"data: {json.dumps(_xai_chunk(finish='stop'))}",
        "data: [DONE]",
    ]
    mock_client = _make_xai_mock(lines)

    with patch("api.agent.httpx.AsyncClient", return_value=mock_client):
        with client.stream("POST", "/api/agent/chat", json=BASE_PAYLOAD) as r:
            events = [json.loads(l[6:]) for l in r.iter_lines() if l.startswith("data: ")]

    tc = next((e for e in events if e["type"] == "tool_call"), None)
    assert tc is not None, "Fallback should synthesize a tool_call event"
    assert tc["name"] == "apply_canvas_ops"
    assert len(tc["args"]["ops"]) == 3

    tr = next((e for e in events if e["type"] == "tool_result"), None)
    assert tr is not None
    assert tr["success"] is True


def test_fallback_parser_ignores_plain_prose(client):
    """Model responds with prose (not JSON) → no tool_call synthesized, just done."""
    lines = [
        f"data: {json.dumps(_xai_chunk('I cannot help with that.'))}",
        f"data: {json.dumps(_xai_chunk(finish='stop'))}",
        "data: [DONE]",
    ]
    mock_client = _make_xai_mock(lines)

    with patch("api.agent.httpx.AsyncClient", return_value=mock_client):
        with client.stream("POST", "/api/agent/chat", json=BASE_PAYLOAD) as r:
            events = [json.loads(l[6:]) for l in r.iter_lines() if l.startswith("data: ")]

    assert not any(e["type"] == "tool_call" for e in events)
    assert any(e["type"] == "done" for e in events)


def test_fallback_parser_extracts_fenced_json_with_prose_prefix(client):
    """Model outputs prose + ```json block → fallback still extracts ops from the fence."""
    ops = {"ops": [{"op": "create_card", "id": "x1", "title": "Build", "x": 80, "y": 200}]}
    response_text = f"Here is the pipeline:\n```json\n{json.dumps(ops)}\n```"
    lines = [
        f"data: {json.dumps(_xai_chunk(response_text))}",
        f"data: {json.dumps(_xai_chunk(finish='stop'))}",
        "data: [DONE]",
    ]
    mock_client = _make_xai_mock(lines)

    with patch("api.agent.httpx.AsyncClient", return_value=mock_client):
        with client.stream("POST", "/api/agent/chat", json=BASE_PAYLOAD) as r:
            events = [json.loads(l[6:]) for l in r.iter_lines() if l.startswith("data: ")]

    tc = next((e for e in events if e["type"] == "tool_call"), None)
    assert tc is not None, "Fallback should extract ops from fenced block even with prose prefix"
    assert tc["args"]["ops"][0]["title"] == "Build"


def test_fallback_parser_extracts_embedded_ops_object(client):
    """Model outputs prose with embedded {\"ops\":[...]} → fallback extracts from brace position."""
    ops = {"ops": [{"op": "create_card", "id": "x1", "title": "Test", "x": 80, "y": 200}]}
    response_text = f"Planning done. {json.dumps(ops)}"
    lines = [
        f"data: {json.dumps(_xai_chunk(response_text))}",
        f"data: {json.dumps(_xai_chunk(finish='stop'))}",
        "data: [DONE]",
    ]
    mock_client = _make_xai_mock(lines)

    with patch("api.agent.httpx.AsyncClient", return_value=mock_client):
        with client.stream("POST", "/api/agent/chat", json=BASE_PAYLOAD) as r:
            events = [json.loads(l[6:]) for l in r.iter_lines() if l.startswith("data: ")]

    tc = next((e for e in events if e["type"] == "tool_call"), None)
    assert tc is not None, "Fallback should extract ops embedded in prose"
    assert tc["args"]["ops"][0]["title"] == "Test"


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


def test_xai_403_streams_forbidden_error_with_detail(client):
    mock_response = MagicMock()
    mock_response.status_code = 403
    mock_response.aread = AsyncMock(
        return_value=b'{"error": "Your team doesn\'t have any credits yet."}'
    )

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

    err = next(e for e in events if e["type"] == "error")
    assert err["code"] == "forbidden"
    assert "credits" in err["message"].lower()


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
