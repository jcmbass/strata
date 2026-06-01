from __future__ import annotations

from typing import Annotated, Literal, Union
from pydantic import BaseModel, Field


TechKey = Literal[
    "github",
    "npm",
    "vite",
    "webpack",
    "vitest",
    "eslint",
    "docker",
    "kubernetes",
    "prometheus",
    "terminal",
]


class CreateCardOp(BaseModel):
    op: Literal["create_card"]
    id: str
    title: str = Field(max_length=200)
    x: float = 80
    y: float = 200
    width: float = 260
    height: float = 200
    tech: TechKey | None = None


class DeleteCardOp(BaseModel):
    op: Literal["delete_card"]
    id: str


class ConnectCardsOp(BaseModel):
    op: Literal["connect_cards"]
    from_id: str
    to_id: str


class DisconnectCardsOp(BaseModel):
    op: Literal["disconnect_cards"]
    connection_id: str


class MoveCardOp(BaseModel):
    op: Literal["move_card"]
    id: str
    x: float
    y: float


class SetLabelOp(BaseModel):
    op: Literal["set_label"]
    id: str
    title: str = Field(max_length=200)


LogKind = Literal["cmd", "info", "dim", "success", "warn", "error"]


class CustomLogLine(BaseModel):
    text: str = Field(max_length=500)
    kind: LogKind = "info"


class UpdateCardOp(BaseModel):
    """
    General-purpose card edit. Any field omitted / null is left unchanged.
    To clear a previously-set custom_logs override and return to the tech
    template, pass `custom_logs: []` (empty list).
    """

    op: Literal["update_card"]
    id: str
    title: Annotated[str, Field(max_length=200)] | None = None
    tech: TechKey | None = None
    custom_logs: list[CustomLogLine] | None = None


Op = Annotated[
    Union[
        CreateCardOp,
        DeleteCardOp,
        ConnectCardsOp,
        DisconnectCardsOp,
        MoveCardOp,
        SetLabelOp,
        UpdateCardOp,
    ],
    Field(discriminator="op"),
]


class SerializedCard(BaseModel):
    id: str
    title: str = Field(max_length=200)
    x: float
    y: float
    width: float
    height: float


class SerializedConnection(BaseModel):
    id: str
    from_id: str
    to_id: str


class SerializedCanvasState(BaseModel):
    cards: list[SerializedCard] = []
    connections: list[SerializedConnection] = []


class ChatMessage(BaseModel):
    # "system" is intentionally excluded — system prompts are built server-side only.
    # Accepting a client-supplied system role would allow prompt injection via the
    # message history.
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class ChatRequest(BaseModel):
    messages: list[ChatMessage]
    canvas_state: SerializedCanvasState = Field(default_factory=SerializedCanvasState)
