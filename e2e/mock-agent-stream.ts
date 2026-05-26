/**
 * Fake SSE payload that the test injects in place of a real xAI response.
 *
 * Shape mirrors `_agent_stream` in api/agent.py: get_state → tool_result →
 * apply_canvas_ops with a 5-stage Node.js pipeline → tool_result → done.
 *
 * Returning the full body in one fulfill() collapses streaming into a
 * single chunk, but the frontend's SSE parser handles that case the same
 * way as line-by-line streaming, so the assertion surface is identical.
 */
export function mockAgentResponse(): string {
  const ts = Date.now();
  const id = (n: number) => `s${ts}-${n}`;

  const ops = [
    { op: "create_card", id: id(1), title: "Checkout Code",         x: 80,   y: 200, width: 260, height: 200, tech: "github" },
    { op: "create_card", id: id(2), title: "Install Dependencies",  x: 400,  y: 200, width: 260, height: 200, tech: "npm" },
    { op: "create_card", id: id(3), title: "Run Tests",             x: 720,  y: 200, width: 260, height: 200, tech: "vitest" },
    { op: "create_card", id: id(4), title: "Build App",             x: 1040, y: 200, width: 260, height: 200, tech: "vite" },
    { op: "create_card", id: id(5), title: "Deploy",                x: 1360, y: 200, width: 260, height: 200, tech: "kubernetes" },
    { op: "connect_cards", from_id: id(1), to_id: id(2) },
    { op: "connect_cards", from_id: id(2), to_id: id(3) },
    { op: "connect_cards", from_id: id(3), to_id: id(4) },
    { op: "connect_cards", from_id: id(4), to_id: id(5) },
  ];

  const events = [
    { type: "tool_call",   call_id: "call-state",  name: "get_state",        args: {} },
    { type: "tool_result", call_id: "call-state",  success: true,            summary: "" },
    { type: "tool_call",   call_id: "call-ops",    name: "apply_canvas_ops", args: { ops } },
    { type: "tool_result", call_id: "call-ops",    success: true,            summary: `Applied ${ops.length} op(s)` },
    { type: "done",        iterations: 2 },
  ];

  return events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
}

export const EXPECTED_STAGE_COUNT = 5;
