# Strata — Enterprise Workflow Canvas (Portfolio Case Study)

**A bleeding-edge React component showcase demonstrating zero-DOM-reflow text layout with Cheng Lou's Pretext.**

[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-blue)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19.2-61dafb)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8.0-646cff)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4.2-38bdf8)](https://tailwindcss.com/)

---

## The Problem

Building a resizable, responsive UI for text-heavy interfaces (chat, dashboards, workflow editors) requires measuring text dimensions before rendering. The browser's native approach — `getBoundingClientRect()`, `measureText()`, or off-screen DOM measurement — triggers synchronous layout reflow, one of the most expensive operations in the rendering pipeline. At 60fps, you have ~16.6ms per frame, and a single reflow can consume 30ms+.

**Pretext** by Cheng Lou (Midjourney) solves this by measuring text *once* via Canvas 2D, then performing pure arithmetic for all subsequent layout calculations. This bypasses the DOM measurement pipeline entirely.

## What Strata Demonstrates

A dark-mode **drawboard canvas** (architect's drafting board aesthetic) where floating, resizable cards simulate enterprise workflow automation pipelines — AI-assisted, with simulated connections to services like Google Drive, GitHub Actions, and Microsoft 365.

### 3 Pretext-Powered Components

| # | Component | Pretext API | What It Shows |
|---|-----------|-------------|---------------|
| **1** | **Activity Log** — Resizable side panel with log bubbles | `prepare()` + `layout()` | Instant height recalculation when panel width changes. No DOM measurement. Each bubble's height is computed via pure arithmetic. |
| **2** | **Text Reflow** — Text flowing around a draggable AI icon | `layoutNextLineRange()` | Variable-width line iteration. When the user drags the AI model shape, text lines flowing through the shape region recalculate their width — no DOM reflow. |
| **3** | **Rich Label Chips** — Connection service badges | `prepareRichInline()` + `walkRichInlineLineRanges()` | Mixed-font inline fragments (each service badge has its own color and weight) reflowing as card width changes during resize. |

### Architecture Highlights

- **Custom pan/zoom** — Middle-click or Space+drag to pan canvas, scroll wheel to zoom toward cursor (clamped 0.1x–5x)
- **Custom drag/resize** — Cards are draggable and resizable via 4 corner handles, using pointer capture API, no third-party library
- **SVG connector lines** — Ray-to-rect intersection algorithm draws lines between connected cards, memoized for performance during drag
- **Undo/Redo command stack** — Ctrl+Z / Ctrl+Y with command pattern (max 50 entries), each action is individually reversible
- **Accessibility** — ARIA roles, keyboard navigation (Tab between cards, Shift+Arrows to resize), semantic HTML structure
- **Dark theme** — Custom zinc/slate palette inspired by Vercel, xAI, and Cursor design systems

## Technical Decisions

**Why Pretext, not a CSS-only approach?** CSS `flex-wrap` and standard DOM layout can handle simple reflow. Pretext enables *programmatic* text measurement — you can know a text block's height *before* rendering it to the DOM. This is essential for virtual lists, custom layout engines, and preventing layout shift. By wrapping Pretext in a `src/pretext/` adapter module, the integration is isolated and testable.

**Why custom drag/resize instead of react-rnd?** Portfolio code should demonstrate that you understand the fundamentals. Pointer capture, coordinate transforms, and React.memo optimization are skills that transfer across frameworks. A library would hide these.

**Why Context + useReducer instead of Zustand?** For a canvas with 3–10 cards, the overhead of an external state manager isn't justified. `React.memo` + `useRef` for drag state keeps renders scoped to the manipulated card.

## Running Locally

```bash
npm install
npm run dev
```

Open http://localhost:5173

## Testing

```bash
npm test          # vitest run (unit + integration)
npm run build     # type-check + production build
```

Tests cover: Pretext adapter hooks (edge cases: empty text, zero width), Card rendering (ARIA labels, resize handles, content), state management.

Test framework: Vitest + React Testing Library + jsdom. Pretext is mocked in test environment since Canvas 2D is unavailable in jsdom.

## What I'd Build Next

- **E2E tests** with Playwright — real browser canvas support enables full Pretext integration testing
- **Canvas state persistence** — serialize card positions and connections to localStorage
- **Collaboration** — WebSocket-based real-time multi-user canvas (CRDT for conflict resolution)
- **Real API integration** — swap simulated connections for actual OAuth flows to Google Drive, GitHub, etc.
- **Mobile/tablet layout** — adaptive sidebar and touch-optimized resize handles

## Accessibility Statement

Strata implements WCAG 2.1 Level A practices:
- Semantic HTML roles (`application`, `region`, `menu`, `menuitem`, `slider`, `separator`)
- Keyboard navigation: Tab cycles cards, Enter selects, Shift+Arrows resize, Escape dismisses toolbar, Ctrl+Z/Y for undo/redo
- ARIA labels on all interactive elements explaining purpose and interaction pattern
- Focus management: selected cards receive visual focus ring

Known limitations: the canvas drawboard pattern relies on spatial interaction that has no perfect keyboard equivalent. The grid and connector lines are decorative (`aria-hidden`).

## Stack

React 19 | TypeScript 6 | Vite 8 | Tailwind CSS 4 | Pretext 0.0.6 | Vitest 4

Deployed on Vercel (free tier).

---

Built by [Your Name] — React & TypeScript Developer, El Salvador (GMT-6)
