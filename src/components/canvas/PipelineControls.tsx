import { useCallback, useRef, useState } from "react";
import { useCanvasState, useCanvasDispatch } from "../../context/CanvasContext";
import type { CardData, TechKey } from "../../types";
import { detectTech } from "../cards/cardTech";
import { pickDuration } from "../cards/cardLogs";

/**
 * Topological run order based on connections.
 * Returns "waves": each wave is a set of cards whose deps are already complete.
 * Wave N can run in parallel; wave N+1 waits for N to finish.
 */
function buildRunWaves(cards: CardData[], edges: { from: string; to: string }[]): string[][] {
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const c of cards) {
    indeg.set(c.id, 0);
    adj.set(c.id, []);
  }
  for (const e of edges) {
    if (!indeg.has(e.from) || !indeg.has(e.to)) continue;
    adj.get(e.from)!.push(e.to);
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }

  const waves: string[][] = [];
  let frontier = cards.filter((c) => (indeg.get(c.id) ?? 0) === 0).map((c) => c.id);
  const visited = new Set<string>();

  while (frontier.length > 0) {
    waves.push(frontier);
    for (const id of frontier) visited.add(id);
    const next: string[] = [];
    for (const id of frontier) {
      for (const child of adj.get(id) ?? []) {
        const d = (indeg.get(child) ?? 0) - 1;
        indeg.set(child, d);
        if (d === 0) next.push(child);
      }
    }
    frontier = next;
  }

  // Any cycles or orphans → flush at the end so they still run
  const stragglers = cards.map((c) => c.id).filter((id) => !visited.has(id));
  if (stragglers.length) waves.push(stragglers);
  return waves;
}

export function PipelineControls() {
  const { cards, connections } = useCanvasState();
  const dispatch = useCanvasDispatch();
  const [isRunning, setIsRunning] = useState(false);
  const cancelRef = useRef(false);

  const reset = useCallback(() => {
    cancelRef.current = true;
    dispatch({ type: "RESET_ALL_RUN_STATES" });
    dispatch({ type: "SET_QUEUED_CARDS", ids: [] });
    setIsRunning(false);
  }, [dispatch]);

  const runAll = useCallback(async () => {
    if (cards.length === 0 || isRunning) return;
    cancelRef.current = false;
    setIsRunning(true);
    dispatch({ type: "RESET_ALL_RUN_STATES" });

    const edges = connections.map((c) => ({ from: c.fromCardId, to: c.toCardId }));
    const waves = buildRunWaves(cards, edges);

    // Pre-mark every queued card (everything beyond wave 0) so they pulse from the start.
    const allQueued = waves.slice(1).flat();
    if (allQueued.length) dispatch({ type: "SET_QUEUED_CARDS", ids: allQueued });

    for (let i = 0; i < waves.length; i++) {
      if (cancelRef.current) break;
      const wave = waves[i];

      // Cards in this wave are no longer "queued" — they're starting now.
      const remainingQueued = waves.slice(i + 1).flat();
      dispatch({ type: "SET_QUEUED_CARDS", ids: remainingQueued });

      const cardObjs = wave
        .map((id) => cards.find((c) => c.id === id))
        .filter(Boolean) as CardData[];

      for (const c of cardObjs) {
        dispatch({ type: "SET_CARD_RUN_STATE", id: c.id, runState: "running" });
      }

      const longest = Math.max(
        ...cardObjs.map((c) => {
          const tech: TechKey = c.tech ?? detectTech(c.title);
          return pickDuration(tech, c.id);
        })
      );
      await new Promise((r) => setTimeout(r, longest + 250));
    }

    dispatch({ type: "SET_QUEUED_CARDS", ids: [] });
    setIsRunning(false);
  }, [cards, connections, dispatch, isRunning]);

  if (cards.length === 0) return null;

  return (
    <div className="absolute top-3 left-3 z-20 flex items-center gap-1.5 rounded-xl border border-card-border bg-canvas-elevated/90 backdrop-blur-md px-1.5 py-1 shadow-lg">
      <button
        type="button"
        onClick={runAll}
        disabled={isRunning}
        className="focus-ring flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-text-primary hover:bg-accent/15 hover:text-accent transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed"
        aria-label="Run pipeline"
        title="Run pipeline (topological order, parallel where possible)"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden>
          <path d="M7 5l13 7-13 7V5z" fill="currentColor" />
        </svg>
        {isRunning ? "Running…" : "Run pipeline"}
      </button>
      <div className="w-px h-4 bg-card-border" />
      <button
        type="button"
        onClick={reset}
        className="focus-ring flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-text-muted hover:bg-card-bg hover:text-text-primary transition-colors duration-150"
        aria-label="Reset all stages"
        title="Reset all stages to idle"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M3 12a9 9 0 1015-6.7L21 3M21 3v6h-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Reset
      </button>
      <div className="w-px h-4 bg-card-border" />
      <span className="px-1.5 text-[10px] text-text-muted select-none">
        {cards.length} stage{cards.length === 1 ? "" : "s"} · {connections.length} link{connections.length === 1 ? "" : "s"}
      </span>
    </div>
  );
}
