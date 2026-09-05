import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import type { AgentLogEntry, AgentStatus } from "../agent/useAgent";

// ---------------------------------------------------------------------------
// Regression guard for the persistent ASCII face.
//
// The face used to live inside the empty state, which unmounts as soon as
// the log receives its first entry — so it vanished the moment the user
// sent a message. It now lives in a banner that stays mounted for the whole
// session and whose mood tracks the agent / pipeline / input.
// ---------------------------------------------------------------------------

const agentState: {
  status: AgentStatus;
  log: AgentLogEntry[];
} = { status: "idle", log: [] };
const pipelineState = { isRunning: false };

vi.mock("../agent/AgentProvider", () => ({
  useAgentContext: () => ({
    status: agentState.status,
    log: agentState.log,
    submit: vi.fn(),
    abort: vi.fn(),
    clearLog: vi.fn(),
    inputRef: { current: null },
  }),
}));

vi.mock("../components/canvas/PipelineRunnerContext", () => ({
  usePipelineRunner: () => ({
    isRunning: pipelineState.isRunning,
    runAll: vi.fn(),
    reset: vi.fn(),
  }),
}));

import { ActivityLog } from "../components/activity/ActivityLog";

const CONVERSATION: AgentLogEntry[] = [
  { id: "u1", type: "user", content: "CI/CD pipeline for Node.js" },
  { id: "a1", type: "assistant", content: "Setting up a five-stage pipeline." },
];

function setState(status: AgentStatus, log: AgentLogEntry[], pipelineRunning = false) {
  agentState.status = status;
  agentState.log = log;
  pipelineState.isRunning = pipelineRunning;
}

const face = () => screen.getByRole("img", { name: /Strata Agent/ });

beforeAll(() => {
  // jsdom has neither canvas nor scrollIntoView; the face degrades to an
  // empty box (palette can't be measured) and the auto-scroll is a no-op.
  Element.prototype.scrollIntoView = vi.fn();
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as never;
});

describe("ActivityLog — persistent face", () => {
  it("shows the face and the hints on the empty state", () => {
    setState("idle", []);
    render(<ActivityLog />);
    expect(face()).toBeInTheDocument();
    expect(face()).toHaveAttribute("data-mood", "smile");
    expect(screen.getByText("Strata Agent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /CI\/CD pipeline for Node\.js/ })).toBeInTheDocument();
  });

  it("keeps the face mounted once the conversation has messages", () => {
    setState("done", CONVERSATION);
    render(<ActivityLog />);
    expect(face()).toBeInTheDocument();
    // The hints are gone, the messages are there.
    expect(screen.queryByRole("button", { name: /CI\/CD pipeline for Node\.js/ })).toBeNull();
    expect(screen.getByText("Setting up a five-stage pipeline.")).toBeInTheDocument();
  });

  it("thinks while running with no assistant text yet", () => {
    setState("running", [
      CONVERSATION[0],
      { id: "a1", type: "assistant", content: "" },
    ]);
    render(<ActivityLog />);
    expect(face()).toHaveAttribute("data-mood", "thinking");
  });

  it("talks while assistant prose is streaming", () => {
    setState("running", CONVERSATION);
    render(<ActivityLog />);
    expect(face()).toHaveAttribute("data-mood", "talking");
  });

  it("does not talk while the stream is raw JSON ops", () => {
    setState("running", [
      CONVERSATION[0],
      { id: "a1", type: "assistant", content: '{"ops": [' },
    ]);
    render(<ActivityLog />);
    expect(face()).toHaveAttribute("data-mood", "thinking");
  });

  it("goes back to thinking once a tool call follows the prose", () => {
    setState("running", [
      ...CONVERSATION,
      { id: "t1", type: "tool_call", content: "Applying canvas ops…", callId: "c1", toolName: "apply_canvas_ops" },
    ]);
    render(<ActivityLog />);
    expect(face()).toHaveAttribute("data-mood", "thinking");
  });

  it("is concerned after an error", () => {
    setState("error", [
      CONVERSATION[0],
      { id: "e1", type: "error", content: "xAI returned HTTP 403" },
    ]);
    render(<ActivityLog />);
    expect(face()).toHaveAttribute("data-mood", "concerned");
  });

  it("gets excited while the pipeline runs on the canvas", () => {
    setState("done", CONVERSATION, true);
    render(<ActivityLog />);
    expect(face()).toHaveAttribute("data-mood", "excited");
  });

  it("listens while the user types, then settles back to a smile", () => {
    setState("idle", []);
    render(<ActivityLog />);
    const input = screen.getByRole("textbox", { name: "Message input" });
    act(() => {
      fireEvent.focus(input);
    });
    expect(face()).toHaveAttribute("data-mood", "listening");
    act(() => {
      fireEvent.blur(input);
    });
    expect(face()).toHaveAttribute("data-mood", "smile");
    act(() => {
      fireEvent.change(input, { target: { value: "Docker deploy" } });
    });
    expect(face()).toHaveAttribute("data-mood", "listening");
  });

  it("celebrates briefly when the agent turn completes", () => {
    vi.useFakeTimers();
    try {
      setState("running", [
        CONVERSATION[0],
        { id: "a1", type: "assistant", content: "" },
      ]);
      const { rerender } = render(<ActivityLog />);
      expect(face()).toHaveAttribute("data-mood", "thinking");

      setState("done", CONVERSATION);
      rerender(<ActivityLog />);
      expect(face()).toHaveAttribute("data-mood", "happy");

      act(() => {
        vi.advanceTimersByTime(4000);
      });
      expect(face()).toHaveAttribute("data-mood", "smile");
    } finally {
      vi.useRealTimers();
    }
  });
});
