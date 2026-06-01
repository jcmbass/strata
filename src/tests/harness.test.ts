import { describe, it, expect, vi, beforeEach } from "vitest";
import { executeOp, serializeCanvasState, runAgent } from "../agent/harness";
import type { CanvasState } from "../types";
import type { ChatMessage } from "../agent/types.gen";
import type { HarnessCallbacks } from "../agent/harness";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("../agent/client", () => ({ streamChat: vi.fn() }));
vi.mock("../agent/transactions", () => ({
  snapshot: vi.fn((s: CanvasState) => JSON.parse(JSON.stringify(s))),
  rollback: vi.fn(),
}));

import { streamChat } from "../agent/client";
import { rollback } from "../agent/transactions";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const emptyCanvas: CanvasState = {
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

const canvasWithCard: CanvasState = {
  ...emptyCanvas,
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
};

// ---------------------------------------------------------------------------
// serializeCanvasState
// ---------------------------------------------------------------------------

describe("serializeCanvasState", () => {
  it("flattens position/size into x/y/width/height", () => {
    const result = serializeCanvasState(canvasWithCard);
    expect(result.cards[0]).toEqual({
      id: "c1",
      title: "Source",
      x: 100,
      y: 200,
      width: 200,
      height: 120,
    });
  });

  it("converts connection fromCardId/toCardId to from_id/to_id", () => {
    const result = serializeCanvasState(canvasWithCard);
    expect(result.connections[0]).toEqual({
      id: "conn-1",
      from_id: "c1",
      to_id: "c2",
    });
  });

  it("returns empty arrays for empty canvas", () => {
    const result = serializeCanvasState(emptyCanvas);
    expect(result.cards).toHaveLength(0);
    expect(result.connections).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// executeOp
// ---------------------------------------------------------------------------

describe("executeOp", () => {
  it("create_card → ADD_CARD with position and size defaults", () => {
    const dispatch = vi.fn();
    const ok = executeOp({ op: "create_card", id: "c1", title: "Build" }, dispatch);
    expect(ok).toBe(true);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ADD_CARD",
        card: expect.objectContaining({
          id: "c1",
          title: "Build",
          position: { x: 80, y: 200 },
          size: { width: 260, height: 200 },
          runState: "idle",
        }),
      })
    );
  });

  it("create_card forwards tech hint when provided", () => {
    const dispatch = vi.fn();
    executeOp({ op: "create_card", id: "c3", title: "Build App", tech: "vite" }, dispatch);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        card: expect.objectContaining({ tech: "vite" }),
      })
    );
  });

  it("create_card uses provided x/y/width/height when given", () => {
    const dispatch = vi.fn();
    executeOp({ op: "create_card", id: "c2", title: "Deploy", x: 340, y: 300, width: 220, height: 130 }, dispatch);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        card: expect.objectContaining({
          position: { x: 340, y: 300 },
          size: { width: 220, height: 130 },
        }),
      })
    );
  });

  it("delete_card → DELETE_CARD", () => {
    const dispatch = vi.fn();
    const ok = executeOp({ op: "delete_card", id: "c1" }, dispatch);
    expect(ok).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ type: "DELETE_CARD", id: "c1" });
  });

  it("connect_cards → ADD_CONNECTION with composite id", () => {
    const dispatch = vi.fn();
    const ok = executeOp({ op: "connect_cards", from_id: "c1", to_id: "c2" }, dispatch);
    expect(ok).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({
      type: "ADD_CONNECTION",
      connection: { id: "conn-c1-c2", fromCardId: "c1", toCardId: "c2" },
    });
  });

  it("disconnect_cards → REMOVE_CONNECTION", () => {
    const dispatch = vi.fn();
    const ok = executeOp({ op: "disconnect_cards", connection_id: "conn-1" }, dispatch);
    expect(ok).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ type: "REMOVE_CONNECTION", id: "conn-1" });
  });

  it("move_card → MOVE_CARD", () => {
    const dispatch = vi.fn();
    const ok = executeOp({ op: "move_card", id: "c1", x: 300, y: 400 }, dispatch);
    expect(ok).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({
      type: "MOVE_CARD",
      id: "c1",
      position: { x: 300, y: 400 },
    });
  });

  it("set_label → UPDATE_CARD_TITLE", () => {
    const dispatch = vi.fn();
    const ok = executeOp({ op: "set_label", id: "c1", title: "Renamed" }, dispatch);
    expect(ok).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({
      type: "UPDATE_CARD_TITLE",
      id: "c1",
      title: "Renamed",
    });
  });

  it("update_card with title only → UPDATE_CARD patch", () => {
    const dispatch = vi.fn();
    executeOp({ op: "update_card", id: "c1", title: "Renamed" }, dispatch);
    expect(dispatch).toHaveBeenCalledWith({
      type: "UPDATE_CARD",
      id: "c1",
      patch: { title: "Renamed" },
    });
  });

  it("update_card with tech change → UPDATE_CARD patch", () => {
    const dispatch = vi.fn();
    executeOp({ op: "update_card", id: "c1", tech: "docker" }, dispatch);
    expect(dispatch).toHaveBeenCalledWith({
      type: "UPDATE_CARD",
      id: "c1",
      patch: { tech: "docker" },
    });
  });

  it("update_card with custom_logs maps to internal CustomLogLine[]", () => {
    const dispatch = vi.fn();
    executeOp(
      {
        op: "update_card",
        id: "c1",
        custom_logs: [
          { text: "$ deploy.sh", kind: "cmd" },
          { text: "deploying…" }, // omit kind — should default to "info"
          { text: "✓ done", kind: "success" },
        ],
      },
      dispatch
    );
    expect(dispatch).toHaveBeenCalledWith({
      type: "UPDATE_CARD",
      id: "c1",
      patch: {
        customLogs: [
          { text: "$ deploy.sh", kind: "cmd" },
          { text: "deploying…", kind: "info" },
          { text: "✓ done", kind: "success" },
        ],
      },
    });
  });

  it("update_card with custom_logs: [] passes through (reducer treats it as clear)", () => {
    const dispatch = vi.fn();
    executeOp({ op: "update_card", id: "c1", custom_logs: [] }, dispatch);
    expect(dispatch).toHaveBeenCalledWith({
      type: "UPDATE_CARD",
      id: "c1",
      patch: { customLogs: [] },
    });
  });

  it("update_card ignores null fields (no-change semantics)", () => {
    const dispatch = vi.fn();
    executeOp(
      { op: "update_card", id: "c1", title: null, tech: null, custom_logs: null },
      dispatch
    );
    expect(dispatch).toHaveBeenCalledWith({
      type: "UPDATE_CARD",
      id: "c1",
      patch: {},
    });
  });
});

// ---------------------------------------------------------------------------
// runAgent
// ---------------------------------------------------------------------------

type MockedCallbacks = HarnessCallbacks & {
  dispatch: ReturnType<typeof vi.fn>;
  pushCommandSilent: ReturnType<typeof vi.fn>;
  onToken: ReturnType<typeof vi.fn>;
  onToolCall: ReturnType<typeof vi.fn>;
  onToolResult: ReturnType<typeof vi.fn>;
  onDone: ReturnType<typeof vi.fn>;
  onError: ReturnType<typeof vi.fn>;
};

function makeCallbacks(): MockedCallbacks {
  // vitest 4's vi.fn() returns a generic Mock<Procedure | Constructable> that
  // TS won't widen to a specific (args) => void signature. We build the object
  // untyped, then cast once at the boundary — the mocks ARE callable with any
  // args at runtime, so the cast is safe.
  const mocks = {
    getCanvasState: () => emptyCanvas,
    dispatch: vi.fn(),
    pushCommandSilent: vi.fn(),
    onToken: vi.fn(),
    onToolCall: vi.fn(),
    onToolResult: vi.fn(),
    onDone: vi.fn(),
    onError: vi.fn(),
  };
  return mocks as unknown as MockedCallbacks;
}

describe("runAgent", () => {
  beforeEach(() => vi.clearAllMocks());

  it("calls streamChat with serialized canvas state and message", async () => {
    vi.mocked(streamChat).mockResolvedValue(undefined);
    const cb = makeCallbacks();
    await runAgent("Build pipeline", [], cb, new AbortController().signal);
    expect(streamChat).toHaveBeenCalledWith(
      expect.objectContaining({
        canvas_state: { cards: [], connections: [] },
        messages: expect.arrayContaining([{ role: "user", content: "Build pipeline" }]),
      }),
      expect.any(Object),
      expect.any(AbortSignal)
    );
  });

  it("prepends history messages before the new user message", async () => {
    vi.mocked(streamChat).mockResolvedValue(undefined);
    const cb = makeCallbacks();
    const history: ChatMessage[] = [
      { role: "user", content: "previous" },
      { role: "assistant", content: "response" },
    ];
    await runAgent("new msg", history, cb, new AbortController().signal);
    const req = vi.mocked(streamChat).mock.calls[0][0];
    expect(req.messages).toHaveLength(3);
    expect(req.messages[2].content).toBe("new msg");
  });

  it("forwards token events to onToken", async () => {
    vi.mocked(streamChat).mockImplementation(async (_req, handlers) => {
      handlers.onToken("Hello");
      handlers.onToken(" world");
      handlers.onDone(1);
    });
    const cb = makeCallbacks();
    await runAgent("test", [], cb, new AbortController().signal);
    expect(cb.onToken).toHaveBeenCalledWith("Hello");
    expect(cb.onToken).toHaveBeenCalledWith(" world");
  });

  it("executes ops from apply_canvas_ops tool call", async () => {
    vi.mocked(streamChat).mockImplementation(async (_req, handlers) => {
      handlers.onToolCall("call-1", "apply_canvas_ops", {
        ops: [{ op: "create_card", id: "c1", title: "Source" }],
      });
      handlers.onToolResult("call-1", true, "Applied 1 op");
      handlers.onDone(1);
    });
    const cb = makeCallbacks();
    await runAgent("Build CI/CD", [], cb, new AbortController().signal);
    expect(cb.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "ADD_CARD" }));
  });

  it("pushes undo command after done when ops were applied", async () => {
    vi.mocked(streamChat).mockImplementation(async (_req, handlers) => {
      handlers.onToolCall("call-1", "apply_canvas_ops", {
        ops: [{ op: "create_card", id: "c1", title: "Source" }],
      });
      handlers.onToolResult("call-1", true, "Applied 1 op");
      handlers.onDone(1);
    });
    const cb = makeCallbacks();
    await runAgent("Build pipeline", [], cb, new AbortController().signal);
    expect(cb.pushCommandSilent).toHaveBeenCalledWith(
      expect.objectContaining({ label: expect.stringContaining("Build pipeline") })
    );
  });

  it("undo command label is truncated to 40 chars of user message", async () => {
    vi.mocked(streamChat).mockImplementation(async (_req, handlers) => {
      handlers.onToolCall("call-1", "apply_canvas_ops", { ops: [{ op: "create_card", id: "c1", title: "X" }] });
      handlers.onToolResult("call-1", true, "ok");
      handlers.onDone(1);
    });
    const cb = makeCallbacks();
    const long = "Build a complete CI/CD pipeline for a Node.js monorepo with Docker";
    await runAgent(long, [], cb, new AbortController().signal);
    const cmd = cb.pushCommandSilent.mock.calls[0][0];
    expect(cmd.label.length).toBeLessThanOrEqual(50); // "Agent: " + up to 40 chars
  });

  it("does NOT push undo command when no ops were applied", async () => {
    vi.mocked(streamChat).mockImplementation(async (_req, handlers) => {
      handlers.onToken("I can explain that.");
      handlers.onDone(1);
    });
    const cb = makeCallbacks();
    await runAgent("What is CI/CD?", [], cb, new AbortController().signal);
    expect(cb.pushCommandSilent).not.toHaveBeenCalled();
  });

  it("rolls back and calls onError when streamChat emits error after ops applied", async () => {
    vi.mocked(streamChat).mockImplementation(async (_req, handlers) => {
      handlers.onToolCall("call-1", "apply_canvas_ops", { ops: [{ op: "create_card", id: "c1", title: "X" }] });
      handlers.onToolResult("call-1", true, "ok");
      handlers.onError("api_error", "xAI returned 500");
    });
    const cb = makeCallbacks();
    await runAgent("test", [], cb, new AbortController().signal);
    expect(rollback).toHaveBeenCalled();
    expect(cb.onError).toHaveBeenCalledWith("api_error", "xAI returned 500");
    expect(cb.onDone).not.toHaveBeenCalled();
  });

  it("rolls back when a tool_result reports failure", async () => {
    vi.mocked(streamChat).mockImplementation(async (_req, handlers) => {
      handlers.onToolCall("call-1", "apply_canvas_ops", { ops: [{ op: "create_card", id: "c1", title: "X" }] });
      handlers.onToolResult("call-1", false, "validation error");
      handlers.onDone(1);
    });
    const cb = makeCallbacks();
    await runAgent("test", [], cb, new AbortController().signal);
    expect(rollback).toHaveBeenCalled();
  });

  it("does NOT roll back when error occurs with no prior ops", async () => {
    vi.mocked(streamChat).mockImplementation(async (_req, handlers) => {
      handlers.onError("timeout", "no response");
    });
    const cb = makeCallbacks();
    await runAgent("test", [], cb, new AbortController().signal);
    expect(rollback).not.toHaveBeenCalled();
    expect(cb.onError).toHaveBeenCalledWith("timeout", "no response");
  });

  it("calls onDone with iteration count on success", async () => {
    vi.mocked(streamChat).mockImplementation(async (_req, handlers) => {
      handlers.onDone(3);
    });
    const cb = makeCallbacks();
    await runAgent("test", [], cb, new AbortController().signal);
    expect(cb.onDone).toHaveBeenCalledWith(3);
  });

  it("ignores events after a failure (no double-rollback)", async () => {
    vi.mocked(streamChat).mockImplementation(async (_req, handlers) => {
      handlers.onToolCall("call-1", "apply_canvas_ops", { ops: [{ op: "create_card", id: "c1", title: "X" }] });
      handlers.onError("api_error", "first error");
      // These should be silently ignored
      handlers.onToken("ignored token");
      handlers.onDone(1);
    });
    const cb = makeCallbacks();
    await runAgent("test", [], cb, new AbortController().signal);
    expect(rollback).toHaveBeenCalledTimes(1);
    expect(cb.onToken).not.toHaveBeenCalled();
    expect(cb.onDone).not.toHaveBeenCalled();
  });
});
