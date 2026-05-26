import { useCallback, useEffect, useRef, useState } from "react";
import { useCanvasDispatch } from "../../context/CanvasContext";
import type { RunState, TechKey } from "../../types";
import { buildLogLines, pickDuration, type LogLine } from "./cardLogs";

/**
 * Drives the simulated "run" of a single pipeline card:
 *   idle → running (streams log lines on a realistic cadence) → success → idle (reset)
 *
 * Pretext alignment: each line is appended as it "arrives," giving the terminal
 * body variable-length content that gets laid out by the same useRichText machinery
 * that powers the demo card — no fixed grid, no overflow surprises.
 */
export interface UseCardRunner {
  visibleLines: LogLine[];
  isRunning: boolean;
  play(): void;
  reset(): void;
}

export function useCardRunner(
  cardId: string,
  tech: TechKey,
  runState: RunState,
  onComplete?: (durationMs: number) => void
): UseCardRunner {
  const dispatch = useCanvasDispatch();
  const [visibleLines, setVisibleLines] = useState<LogLine[]>([]);
  const timers = useRef<number[]>([]);
  const startRef = useRef<number>(0);

  const clearTimers = useCallback(() => {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
  }, []);

  const reset = useCallback(() => {
    clearTimers();
    setVisibleLines([]);
    dispatch({ type: "SET_CARD_RUN_STATE", id: cardId, runState: "idle" });
  }, [cardId, dispatch, clearTimers]);

  const play = useCallback(() => {
    clearTimers();
    setVisibleLines([]);
    startRef.current = performance.now();
    dispatch({ type: "SET_CARD_RUN_STATE", id: cardId, runState: "running" });

    const lines = buildLogLines(tech);
    const targetTotal = pickDuration(tech, cardId);
    const naturalTotal = lines.reduce((s, l) => s + l.delayMs, 0);
    const scale = targetTotal / naturalTotal;

    let cumulative = 0;
    for (let i = 0; i < lines.length; i++) {
      cumulative += lines[i].delayMs * scale;
      const at = cumulative;
      const id = window.setTimeout(() => {
        setVisibleLines((prev) => [...prev, lines[i]]);
      }, at);
      timers.current.push(id);
    }

    const doneId = window.setTimeout(() => {
      const ms = Math.round(performance.now() - startRef.current);
      dispatch({ type: "SET_CARD_RUN_STATE", id: cardId, runState: "success", durationMs: ms });
      onComplete?.(ms);
    }, cumulative + 80);
    timers.current.push(doneId);
  }, [cardId, tech, dispatch, clearTimers, onComplete]);

  // External run triggers (pipeline orchestrator) flip runState to "running"
  // without going through play() — kick the simulation in that case.
  const lastSeenRunState = useRef<RunState>(runState);
  useEffect(() => {
    if (lastSeenRunState.current === runState) return;
    if (runState === "running" && visibleLines.length === 0) {
      // Same simulation as play() but without re-dispatching "running"
      const lines = buildLogLines(tech);
      const targetTotal = pickDuration(tech, cardId);
      const naturalTotal = lines.reduce((s, l) => s + l.delayMs, 0);
      const scale = targetTotal / naturalTotal;

      startRef.current = performance.now();
      let cumulative = 0;
      for (let i = 0; i < lines.length; i++) {
        cumulative += lines[i].delayMs * scale;
        const at = cumulative;
        const id = window.setTimeout(() => {
          setVisibleLines((prev) => [...prev, lines[i]]);
        }, at);
        timers.current.push(id);
      }
      const doneId = window.setTimeout(() => {
        const ms = Math.round(performance.now() - startRef.current);
        dispatch({ type: "SET_CARD_RUN_STATE", id: cardId, runState: "success", durationMs: ms });
        onComplete?.(ms);
      }, cumulative + 80);
      timers.current.push(doneId);
    } else if (runState === "idle") {
      clearTimers();
      setVisibleLines([]);
    }
    lastSeenRunState.current = runState;
  }, [runState, tech, cardId, dispatch, clearTimers, visibleLines.length, onComplete]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  return {
    visibleLines,
    isRunning: runState === "running",
    play,
    reset,
  };
}
