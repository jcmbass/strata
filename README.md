# Strata

**A canvas where you describe a build pipeline in natural language and a Grok-powered agent assembles it stage by stage.**

You type "CI/CD pipeline for Node.js with Docker and Kubernetes deploy" into the chat. The agent calls a tool to read the current canvas state, plans the stages, and applies a single batched mutation that creates seven cards and the connections between them — all streamed back over SSE while you watch the cards materialize on the canvas. Press Space and the pipeline runs left-to-right in topological waves, each card streaming simulated tool output that's reflowed grapheme-by-grapheme as the card resizes.

| | |
|---|---|
| **Live demo** | [strata-two-chi.vercel.app](https://strata-two-chi.vercel.app) |
| **Video walkthrough (ES)** | [Loom — español](https://www.loom.com/share/abd21309543947608d8e94d6e395ebe8) |
| **Video walkthrough (EN)** | [Loom — English](https://www.loom.com/share/0d13f8b149d9447ba9c8801d8591b15b) |
| **Stack** | React 19 · TypeScript · Vite · Tailwind v4 · FastAPI · `@chenglou/pretext` · `cmdk` · xAI Grok |
| **Tests** | 32 Python · 52 TypeScript · 1 Playwright E2E |
| **Code** | ~6.2k LOC across `src/` (React) + `api/` (FastAPI proxy) |

---

## What this is

A portfolio case study, built deliberately to push on the parts of a real product that usually get hand-waved: tool-calling agents with rollback semantics, grapheme-aware text layout under live resize, topological pipeline orchestration with proper run-state machines, an undo stack that covers agent-applied batches, and an SSE proxy that doesn't blow up when the upstream model decides it's having a slow day.

It is not a wireframe of a pipeline tool. It is the engine that would sit underneath one — and the agent integration that would make it useful.

## Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser (React + Vite)"]
        Canvas["Canvas<br/>pan/zoom · drag/resize<br/>SVG connectors"]
        Cards["Cards<br/>Pretext log reflow<br/>run-state machine"]
        Chat["Chat panel<br/>SSE consumer<br/>command palette"]
        Harness["Agent harness<br/>snapshot + rollback<br/>undo command pack"]
        Canvas --- Cards
        Chat --> Harness
        Harness --> Canvas
    end

    subgraph Edge["Vercel Edge / FastAPI"]
        Proxy["/api/agent/chat<br/>FastAPI ASGI<br/>StreamingResponse SSE"]
        Tools["tools.py<br/>JSON Schema<br/>op validators"]
        Rate["RateLimiter<br/>10/min/IP"]
        Proxy --- Tools
        Proxy --- Rate
    end

    subgraph xAI["xAI"]
        Grok["grok-4 family<br/>function calling<br/>SSE streaming"]
    end

    Harness -->|"POST /api/agent/chat<br/>messages + canvas_state"| Proxy
    Proxy -->|"chat.completions<br/>stream=true<br/>tools=[apply_canvas_ops]"| Grok
    Grok -->|"token / tool_call deltas"| Proxy
    Proxy -->|"SSE: token / tool_call /<br/>tool_result / error / done"| Harness
```

**Why a proxy and not direct browser → xAI?** Three reasons. (1) The xAI API key cannot ship in client bundles. (2) Server-side rate limiting per IP. (3) The agent is multi-turn — when Grok requests `get_state()`, the proxy answers it from the `canvas_state` payload the browser sent with the request, so the model gets a coherent view without the browser doing a separate fetch. The whole loop runs server-side and only the user-visible events are forwarded over SSE.

## Engineering decisions worth defending

### Snapshot + rollback around every agent batch

The agent can apply N ops in a single tool call. If any op fails validation, the model returns an unknown op, or the SSE stream errors mid-batch, the entire batch is rolled back to a snapshot taken before the first op. The user never sees half a pipeline. On success, the same snapshot becomes the `undo` payload of a single command pushed to the undo stack — so Ctrl+Z reverses "create 7 cards and 6 connections" atomically, not card-by-card. Implementation: `src/agent/harness.ts:140` (`runAgent`) and `src/agent/transaction.ts`.

### Pretext for grapheme-aware log reflow

Each card streams simulated tool output (`$ npm install`, `added 482 packages…`) and that text needs to wrap properly when the user resizes the card. Standard CSS wrapping breaks long unbroken tokens at the wrong points and re-flows asynchronously on the next layout pass. The card uses `@chenglou/pretext`'s `prepareWithSegments` to measure each grapheme cluster once, then re-runs a pure-arithmetic line-breaker on every resize tick. Lines that span the "command prompt" indent on the first row are handled with a `firstRowIndents` array. Implementation: `src/pretext/useLogReflow.ts`.

The same Pretext machinery powers the agent identity in the chat — an ASCII flow field with variable-weight glyphs that paints a face whose mood reacts to agent status. The face uses Pretext's measured character widths to pick glyphs whose typographic weight matches each brightness cell, so the rendered field is literally weight-modulated typography, not a font trick. Implementation: `src/components/agent/AsciiFlow.tsx`.

### Topological pipeline execution with wave grouping

When the user presses Run, the canvas computes a topological order over the connection graph and groups stages into parallel waves (stages with no remaining dependencies run together). Each card has a deterministic state machine — `idle → running → success | error` — and the runner schedules them wave by wave, sleeping per simulated line. Cards in the next wave get a `queued-pulse` animation to telegraph what's about to happen. Implementation: `src/components/canvas/PipelineRunnerContext.tsx`.

### SSE with a fallback parser

xAI's `grok-4` family supports OpenAI-style function calling, but during development one variant of the model occasionally returned tool calls as JSON text in the assistant message instead of as `tool_calls` deltas. Rather than fail those responses, the proxy has a fallback parser (`_try_parse_ops` in `api/agent.py`) that detects markdown-fenced JSON, embedded `{"ops": …}` objects, and bare JSON, and synthesizes a tool call for them. This let me ship before the model behavior fully stabilized and kept working when it did.

### Generous timeout because xAI is sometimes slow

The proxy uses a 90-second timeout (`AGENT_TIMEOUT_S` in `api/agent.py:32`) because the `grok-4` family has been observed taking 30-60 seconds to first token under heavy load. The error message names xAI rather than blaming the client (`"Agent did not respond in 90s — xAI may be under load, try again"`). The cost of an extra minute of wait is much smaller than the cost of misdiagnosing a working agent as broken.

### Command palette as a thin shell over a pure command registry

`src/components/palette/commands.ts` exports `buildCommands(args)` — a pure function returning `PaletteCommand[]` given the current canvas/runner/agent state. The palette UI (`CommandPalette.tsx`, ~120 LOC) is just a `cmdk` modal that renders that list. Adding a command means appending an entry to the registry; the UI doesn't change. Esc handling uses `addEventListener("keydown", …, { capture: true })` + `stopImmediatePropagation()` so the palette wins the key before the canvas's deselect handler sees it.

## Sample prompts that work

Paste these into the chat to see different code paths exercised:

- `CI/CD pipeline for Node.js` — 5-7 stages, single row, full tool-call path
- `Docker build, scan for CVEs, push to ECR, then deploy to EKS` — exercises the `docker` and `kubernetes` log templates
- `Add a Prometheus monitoring stage after Deploy` — multi-turn: model calls `get_state()` first
- `Change the third stage to use webpack instead of vite` — exercises `update_card` op, model picks correct id from canvas state in context
- `Make the test stage show 200 tests passing in 12.4 seconds` — exercises `custom_logs` override on `update_card`

## Running locally

You need: Node 22+, pnpm 10, Python 3.12, and an xAI API key.

```bash
pnpm install                            # frontend deps
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt         # FastAPI + httpx + python-dotenv

cp .env.example .env.local              # then add XAI_API_KEY=…
pnpm dev                                # Vite on :5173
uvicorn api.agent:app --reload --port 8000   # FastAPI in another shell
```

Vite proxies `/api/*` to `localhost:8000` in dev. In production both are served from the same Vercel project.

Useful one-liners:

```bash
pnpm test                # 52 vitest, jsdom + RTL
pytest                   # 32 pytest, no I/O
pnpm test:e2e            # Playwright agent flow with mocked SSE
pnpm build               # tsc -b + vite build
```

## Project layout

```
api/
  agent.py             FastAPI app + SSE proxy + fallback parser
  schemas.py           Pydantic discriminated-union ops (create_card, update_card, …)
  tools.py             JSON Schema for tool calls + execute_tool dispatcher
  rate_limit.py        in-memory sliding-window limiter

src/
  agent/
    harness.ts         runAgent: snapshot, stream, dispatch ops, rollback or commit
    transaction.ts     snapshot + rollback primitives
    client.ts          SSE consumer with abort, error, parse
    AgentProvider.tsx  React context exposing submit/abort/status/log to UI
  pretext/
    useLogReflow.ts    pure reflow function + hook (used by cards)
    useBubbleLayout.ts chat-bubble height calc
    useTextReflow.ts   text-around-shape (kept from earlier iteration)
  components/
    canvas/            DrawboardCanvas, PipelineControls, PipelineRunnerContext
    cards/             Card, useCardRunner, cardLogs.ts (tech log templates)
    activity/          ActivityLog (chat panel)
    agent/             AsciiFlow (Pretext face)
    palette/           CommandPalette + commands registry
    toolbar/, connectors/
  context/             CanvasContext, UndoRedoContext
  tests/               unit + integration (vitest + RTL)

e2e/                   Playwright happy-path with mocked SSE
tests/                 pytest for api/
```

## What's deliberately *not* in here

- **No backend database.** This is a portfolio piece; persisting canvases adds a deploy surface that's not the point.
- **No third-party drag/resize library.** Pointer capture + coordinate transforms is fundamental work I want to demonstrate I can do.
- **No external state manager.** Context + `useReducer` with `React.memo` on cards keeps re-renders scoped; for a 10-card canvas, Zustand would be overhead with no benefit.
- **No styling library beyond Tailwind.** Custom focus rings, keyframes for connector draw / queued pulse / log-line fade-in are all hand-rolled in `src/index.css`.

## Roadmap if this were a real product

- **Persist canvases** — IndexedDB locally, Supabase or Postgres server-side, snapshots per save.
- **Real tool integrations** — the simulated logs are templates; behind each tech key (`docker`, `vitest`, etc.) there's room for a real exec adapter.
- **Collaborative cursors** — CRDT (Yjs) for multi-user edits; the canvas reducer is already pure so the diff is mechanical.
- **Run history** — every Run press is a versioned execution with logs persisted; the agent could be told "the build failed last time at step 4, fix it."

## Accessibility

- `:focus-visible` ring on every interactive surface (`.focus-ring` utility, `src/index.css:182`)
- Keyboard nav: Tab between cards, Enter selects, arrows resize, Esc deselects / cancels palette, Ctrl/Cmd+K opens palette, Ctrl/Cmd+Z undo
- `prefers-reduced-motion: reduce` strict-off: all CSS transitions/animations and the Pretext face's RAF loop collapse to a single static frame
- ARIA: `role="application"` on canvas, `role="complementary"` on chat panel, `role="separator"` on resize handles, semantic labels on every button

## License

MIT — see [LICENSE](LICENSE) if you want to reuse pieces of this.

Built in El Salvador 🇸🇻 by Josue Montecinos — React, TypeScript, agent integrations. Hire me.
