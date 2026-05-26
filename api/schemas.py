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
    title: str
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
    title: str


Op = Annotated[
    Union[
        CreateCardOp,
        DeleteCardOp,
        ConnectCardsOp,
        DisconnectCardsOp,
        MoveCardOp,
        SetLabelOp,
    ],
    Field(discriminator="op"),
]


class SerializedCard(BaseModel):
    id: str
    title: str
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
    role: Literal["user", "assistant", "system"]
    content: str


class ChatRequest(BaseModel):
    messages: list[ChatMessage]
    canvas_state: SerializedCanvasState = Field(default_factory=SerializedCanvasState)
