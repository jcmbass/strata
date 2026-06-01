import { describe, it, expect, vi } from "vitest";
import { snapshot, rollback } from "../agent/transaction";
import type { CanvasState } from "../types";

const baseState: CanvasState = {
  cards: [
    {
      id: "c1",
      title: "Source",
      position: { x: 100, y: 200 },
      size: { width: 200, height: 120 },
      connectedTo: [],
    },
  ],
  connections: [{ id: "conn-1", fromCardId: "c1", toCardId: "c2" }],
  viewport: { offset: { x: 0, y: 0 }, scale: 1 },
  selectedCardId: null,
  editingCardId: null,
  connectingFromId: null,
  toolbarPosition: null,
  toolbarVisible: false,
  queuedCardIds: [],
};

describe("snapshot", () => {
  it("returns a different object reference (deep copy)", () => {
    const copy = snapshot(baseState);
    expect(copy).not.toBe(baseState);
  });

  it("returns different array references for cards and connections", () => {
    const copy = snapshot(baseState);
    expect(copy.cards).not.toBe(baseState.cards);
    expect(copy.connections).not.toBe(baseState.connections);
  });

  it("preserves all card field values", () => {
    const copy = snapshot(baseState);
    expect(copy.cards[0]).toEqual(baseState.cards[0]);
  });

  it("modifying the copy does not affect the original", () => {
    const copy = snapshot(baseState);
    copy.cards[0].title = "MUTATED";
    expect(baseState.cards[0].title).toBe("Source");
  });

  it("handles completely empty canvas", () => {
    const empty: CanvasState = {
      cards: [],
      connections: [],
      viewport: { offset: { x: 0, y: 0 }, scale: 1 },
      selectedCardId: null,
      editingCardId: null,
      connectingFromId: null,
      toolbarPosition: null,
      toolbarVisible: false,
      queuedCardIds: [],
    };
    const copy = snapshot(empty);
    expect(copy.cards).toHaveLength(0);
    expect(copy.connections).toHaveLength(0);
  });
});

describe("rollback", () => {
  it("dispatches RESET_CANVAS with the saved state", () => {
    const dispatch = vi.fn();
    rollback(baseState, dispatch);
    expect(dispatch).toHaveBeenCalledWith({ type: "RESET_CANVAS", state: baseState });
  });

  it("calls dispatch exactly once", () => {
    const dispatch = vi.fn();
    rollback(baseState, dispatch);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});
