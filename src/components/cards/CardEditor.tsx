import { useState, useEffect, useCallback, useRef, memo } from "react";
import type { CardData, TechKey, LogKind } from "../../types";
import { useCanvasState, useCanvasDispatch } from "../../context/CanvasContext";
import { useUndoRedo } from "../../context/UndoRedoContext";
import { TECH_META, detectTech } from "./cardTech";
import { TechIcon } from "./TechIcon";

const LOG_KINDS: LogKind[] = ["cmd", "info", "dim", "success", "warn", "error"];

const KIND_LABELS: Record<LogKind, string> = {
  cmd: "cmd",
  info: "info",
  dim: "dim",
  success: "ok",
  warn: "warn",
  error: "err",
};

const KIND_COLORS: Record<LogKind, string> = {
  cmd: "text-accent",
  info: "text-text-secondary",
  dim: "text-text-muted",
  success: "text-success",
  warn: "text-warning",
  error: "text-error",
};

const PANEL_WIDTH = 272;

interface DraftLog {
  text: string;
  kind: LogKind;
}

/* ── Hoisted static SVG ── */

const CLOSE_ICON = (
  <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden>
    <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
  </svg>
);

const PLUS_ICON = (
  <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden>
    <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
  </svg>
);

const REMOVE_ICON = (
  <svg width="8" height="8" viewBox="0 0 24 24" aria-hidden>
    <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
  </svg>
);

const TECH_KEYS = Object.keys(TECH_META) as TechKey[];

export const CardEditor = memo(function CardEditor({ card }: { card: CardData }) {
  const { viewport } = useCanvasState();
  const dispatch = useCanvasDispatch();
  const { pushCommand } = useUndoRedo();

  const [draftTitle, setDraftTitle] = useState(card.title);
  const [draftTech, setDraftTech] = useState<TechKey>(card.tech ?? detectTech(card.title));
  const [draftLogs, setDraftLogs] = useState<DraftLog[]>(card.customLogs ?? []);

  // Re-sync if the card prop changes identity (e.g. undo restored old values)
  const cardId = card.id;
  const prevCardIdRef = useRef(cardId);
  useEffect(() => {
    if (prevCardIdRef.current !== cardId) {
      setDraftTitle(card.title);
      setDraftTech(card.tech ?? detectTech(card.title));
      setDraftLogs(card.customLogs ?? []);
      prevCardIdRef.current = cardId;
    }
  }, [cardId, card.title, card.tech, card.customLogs]);

  // Screen-space position: right of the card, flipped left if it overflows
  const cardScreenLeft = card.position.x * viewport.scale + viewport.offset.x;
  const cardScreenTop = card.position.y * viewport.scale + viewport.offset.y;
  const cardScreenRight = cardScreenLeft + card.size.width * viewport.scale;

  const flipLeft = cardScreenRight + PANEL_WIDTH + 12 > window.innerWidth - 8;
  const finalLeft = flipLeft ? cardScreenLeft - PANEL_WIDTH - 12 : cardScreenRight + 12;
  const finalTop = Math.max(8, Math.min(cardScreenTop, window.innerHeight - 440));

  const close = useCallback(() => {
    dispatch({ type: "CLOSE_CARD_EDITOR" });
  }, [dispatch]);

  // Escape closes the editor (capture phase, before global Escape handlers)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        close();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [close]);

  const titleInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    titleInputRef.current?.focus();
    titleInputRef.current?.select();
  }, []);

  const handleSave = useCallback(() => {
    const newTitle = draftTitle.trim() || card.title;
    const newLogs = draftLogs.filter((l) => l.text.trim() !== "");

    const newPatch = { title: newTitle, tech: draftTech, customLogs: newLogs };
    const origPatch = {
      title: card.title,
      tech: card.tech,
      customLogs: card.customLogs ?? [],
    };

    pushCommand({
      execute: () => dispatch({ type: "UPDATE_CARD", id: card.id, patch: newPatch }),
      undo: () => dispatch({ type: "UPDATE_CARD", id: card.id, patch: origPatch }),
      label: "Edit card",
    });
    close();
  }, [draftTitle, draftTech, draftLogs, card, dispatch, pushCommand, close]);

  const addLogLine = useCallback(() => {
    setDraftLogs((prev) => [...prev, { text: "", kind: "info" }]);
  }, []);

  const removeLogLine = useCallback((i: number) => {
    setDraftLogs((prev) => prev.filter((_, idx) => idx !== i));
  }, []);

  const updateLogText = useCallback((i: number, text: string) => {
    setDraftLogs((prev) => prev.map((l, idx) => (idx === i ? { ...l, text } : l)));
  }, []);

  const cycleLogKind = useCallback((i: number) => {
    setDraftLogs((prev) =>
      prev.map((l, idx) => {
        if (idx !== i) return l;
        const next = LOG_KINDS[(LOG_KINDS.indexOf(l.kind) + 1) % LOG_KINDS.length];
        return { ...l, kind: next };
      })
    );
  }, []);

  return (
    <>
      {/* Invisible backdrop — click outside to dismiss */}
      <div className="fixed inset-0 z-40" onClick={close} aria-hidden="true" />

      {/* Editor panel */}
      <div
        className="fixed z-50 flex flex-col rounded-xl border border-card-border bg-canvas-elevated shadow-2xl backdrop-blur-sm animate-fade-in"
        style={{
          left: finalLeft,
          top: finalTop,
          width: PANEL_WIDTH,
          maxHeight: "min(80vh, 580px)",
        }}
        role="dialog"
        aria-label="Edit card"
        // Stop pointer events from falling through to the canvas
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-card-border px-3 py-2.5 shrink-0">
          <span className="text-[10px] font-semibold text-text-secondary tracking-widest uppercase">
            Edit Stage
          </span>
          <button
            type="button"
            onClick={close}
            className="focus-ring inline-flex items-center justify-center size-5 rounded text-text-muted hover:text-text-primary transition-colors"
            aria-label="Close editor"
          >
            {CLOSE_ICON}
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex flex-col gap-4 overflow-y-auto scrollbar-floating px-3 py-3">

          {/* ── Title ── */}
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-medium text-text-muted uppercase tracking-widest">
              Title
            </span>
            <input
              ref={titleInputRef}
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSave();
                // Escape handled by the capture-phase listener above
              }}
              className="w-full rounded-md border border-card-border bg-card-bg px-2.5 py-1.5 text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none transition-colors"
              placeholder="Stage name"
            />
          </label>

          {/* ── Technology ── */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-medium text-text-muted uppercase tracking-widest">
              Technology
            </span>
            <div className="grid grid-cols-5 gap-1">
              {TECH_KEYS.map((key) => {
                const meta = TECH_META[key];
                const isSelected = draftTech === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDraftTech(key)}
                    className={`focus-ring flex flex-col items-center gap-1 rounded-lg border py-2 px-1 transition-colors ${
                      isSelected
                        ? "border-accent bg-accent/10 text-text-primary"
                        : "border-card-border bg-card-bg text-text-muted hover:bg-card-hover hover:text-text-secondary"
                    }`}
                    title={meta.label}
                    aria-pressed={isSelected}
                    aria-label={meta.label}
                  >
                    <TechIcon tech={key} size={14} />
                    <span className="text-[9px] leading-none truncate w-full text-center">
                      {meta.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── Terminal Logs ── */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-medium text-text-muted uppercase tracking-widest">
                Terminal Logs
              </span>
              {draftLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDraftLogs([])}
                  className="text-[10px] text-text-muted hover:text-text-secondary transition-colors"
                >
                  Reset to template
                </button>
              )}
            </div>

            {draftLogs.length > 0 && (
              <div
                className="flex flex-col gap-1 overflow-y-auto scrollbar-floating"
                style={{ maxHeight: 160 }}
              >
                {draftLogs.map((line, i) => (
                  // Index is stable within a single edit session — no reorder, so key=i is fine
                  // eslint-disable-next-line react/no-array-index-key
                  <div key={i} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => cycleLogKind(i)}
                      className={`focus-ring shrink-0 rounded px-1.5 py-0.5 text-[9px] font-mono font-semibold border border-card-border bg-card-bg hover:border-accent/40 transition-colors ${KIND_COLORS[line.kind]}`}
                      title={`Kind: ${line.kind} — click to cycle`}
                      aria-label={`Log kind: ${line.kind}`}
                    >
                      {KIND_LABELS[line.kind]}
                    </button>
                    <input
                      type="text"
                      value={line.text}
                      onChange={(e) => updateLogText(i, e.target.value)}
                      className="min-w-0 flex-1 rounded border border-card-border bg-card-bg px-2 py-0.5 font-mono text-[10px] text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none transition-colors"
                      placeholder="Log text…"
                    />
                    <button
                      type="button"
                      onClick={() => removeLogLine(i)}
                      className="focus-ring shrink-0 inline-flex items-center justify-center size-4 rounded text-text-muted hover:text-error transition-colors"
                      aria-label="Remove line"
                    >
                      {REMOVE_ICON}
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={addLogLine}
              className="focus-ring flex items-center gap-1.5 rounded-md border border-dashed border-card-border px-2.5 py-1.5 text-[11px] text-text-muted hover:border-accent/50 hover:text-text-secondary transition-colors"
            >
              {PLUS_ICON}
              Add log line
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-card-border px-3 py-2.5 shrink-0">
          <button
            type="button"
            onClick={close}
            className="focus-ring rounded-md px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="focus-ring rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent/90 transition-colors"
          >
            Save
          </button>
        </div>
      </div>
    </>
  );
});
