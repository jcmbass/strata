"""Pydantic schema validation — no I/O, no mocking needed."""
import pytest
from pydantic import ValidationError
from api.schemas import (
    CreateCardOp,
    DeleteCardOp,
    ConnectCardsOp,
    MoveCardOp,
    SetLabelOp,
    SerializedCanvasState,
    ChatMessage,
    ChatRequest,
)


def test_create_card_op_defaults():
    op = CreateCardOp(op="create_card", id="c1", title="Source")
    assert op.x == 80
    assert op.y == 200
    assert op.width == 260
    assert op.height == 200
    assert op.tech is None


def test_create_card_op_accepts_tech_hint():
    op = CreateCardOp(op="create_card", id="c1", title="Build App", tech="vite")
    assert op.tech == "vite"


def test_create_card_op_rejects_unknown_tech():
    with pytest.raises(ValidationError):
        CreateCardOp(op="create_card", id="c1", title="Build", tech="bazel")  # type: ignore[arg-type]


def test_create_card_op_custom_position():
    op = CreateCardOp(op="create_card", id="c1", title="Build", x=340, y=300)
    assert op.x == 340
    assert op.y == 300


def test_canvas_state_defaults_to_empty():
    state = SerializedCanvasState()
    assert state.cards == []
    assert state.connections == []


def test_chat_request_defaults_canvas_state():
    req = ChatRequest(messages=[{"role": "user", "content": "hello"}])
    assert req.canvas_state.cards == []


def test_chat_message_valid_roles():
    for role in ("user", "assistant", "system"):
        msg = ChatMessage(role=role, content="test")
        assert msg.role == role


def test_chat_message_invalid_role():
    with pytest.raises(ValidationError):
        ChatMessage(role="agent", content="test")


def test_connect_cards_op():
    op = ConnectCardsOp(op="connect_cards", from_id="c1", to_id="c2")
    assert op.from_id == "c1"
    assert op.to_id == "c2"
