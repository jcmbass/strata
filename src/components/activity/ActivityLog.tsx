import { useState, useCallback, useRef } from "react";
import type { RichInlineSpec } from "../../types";
import { useRichText } from "../../pretext";

interface LogEntry {
  id: string;
  content: RichInlineSpec[];
  timestamp: string;
}

const SAMPLE_LOGS: LogEntry[] = [
  {
    id: "1",
    content: [
      { kind: "code", text: "Build #142" },
      { kind: "text", text: " started — triggered by push to main " },
      { kind: "code", text: "(a3f2c1b)" },
    ],
    timestamp: "12:03:01",
  },
  {
    id: "2",
    content: [
      { kind: "text", text: "Installing dependencies... " },
      { kind: "chip", text: "243 packages", color: "#a855f7" },
      { kind: "text", text: " in 4.2s" },
    ],
    timestamp: "12:03:05",
  },
  {
    id: "3",
    content: [
      { kind: "text", text: "Running type-check... " },
      { kind: "chip", text: "0 errors", color: "#22c55e" },
      { kind: "text", text: " found" },
    ],
    timestamp: "12:03:12",
  },
  {
    id: "4",
    content: [
      { kind: "text", text: "Running test suite... " },
      { kind: "chip", text: "847 passed", color: "#22c55e" },
      { kind: "text", text: ", " },
      { kind: "chip", text: "0 failed", color: "#ef4444" },
    ],
    timestamp: "12:03:28",
  },
  {
    id: "5",
    content: [
      { kind: "text", text: "Building production bundle... " },
      { kind: "chip", text: "1.2MB gzipped", color: "#3b82f6" },
    ],
    timestamp: "12:03:47",
  },
  {
    id: "6",
    content: [
      { kind: "text", text: "Deploying to production " },
      { kind: "code", text: "us-east-1" },
      { kind: "text", text: "..." },
    ],
    timestamp: "12:03:55",
  },
  {
    id: "7",
    content: [
      { kind: "text", text: "Deploy complete. Health check: " },
      { kind: "chip", text: "200 OK", color: "#22c55e" },
      { kind: "text", text: " (142ms)" },
    ],
    timestamp: "12:04:02",
  },
  {
    id: "8",
    content: [
      { kind: "code", text: "GPT-4o" },
      { kind: "text", text: " summary: \"All checks passed. No anomalies detected in telemetry. Ready for traffic.\"" },
    ],
    timestamp: "12:04:03",
  },
];

const DEFAULT_WIDTH = 300;
const MIN_WIDTH = 220;
const MAX_WIDTH = 520;
const LINE_HEIGHT = 18;
const BUBBLE_PADDING = 24; // px-3 py-2 = 12+12 vertical roughly

export function ActivityLog() {
  const [panelWidth, setPanelWidth] = useState(DEFAULT_WIDTH);
  const isResizing = useRef(false);
  const startX = useRef(0);
  const startWidth = useRef(DEFAULT_WIDTH);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    isResizing.current = true;
    startX.current = e.clientX;
    startWidth.current = panelWidth;
  }, [panelWidth]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!isResizing.current) return;
    const dx = startX.current - e.clientX;
    const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth.current + dx));
    setPanelWidth(next);
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent) => {
    if (isResizing.current) {
      isResizing.current = false;
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    }
  }, []);

  return (
    <div
      className="absolute right-0 top-0 bottom-0 z-30 flex flex-col border-l border-card-border bg-canvas-elevated/90 backdrop-blur-sm"
      style={{ width: panelWidth }}
      role="complementary"
      aria-label="Activity log panel. Drag left edge to resize."
    >
      <div
        className="absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-accent/30 transition-colors"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        aria-label="Resize activity log panel"
        role="separator"
        aria-orientation="vertical"
        tabIndex={-1}
      />

      <div className="border-b border-card-border px-4 py-3">
        <h2 className="text-sm font-semibold text-text-primary">Activity Log</h2>
        <p className="text-xs text-text-muted mt-0.5">Pipeline output — resize to see Pretext in action</p>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        {SAMPLE_LOGS.map((entry) => (
          <LogBubble
            key={entry.id}
            content={entry.content}
            timestamp={entry.timestamp}
            containerWidth={panelWidth - 48}
          />
        ))}
      </div>

      <div className="border-t border-card-border px-3 py-2">
        <p className="text-xs text-text-muted">
          Layout via Pretext rich-inline — zero DOM reflow
        </p>
      </div>
    </div>
  );
}

function LogBubble({
  content,
  timestamp,
  containerWidth,
}: {
  content: RichInlineSpec[];
  timestamp: string;
  containerWidth: number;
}) {
  const { lines, totalHeight } = useRichText(
    content,
    containerWidth,
    LINE_HEIGHT
  );

  return (
    <div
      className="rounded-lg border border-card-border bg-card-bg/60 px-3 py-2"
      style={{ minHeight: totalHeight + BUBBLE_PADDING }}
    >
      <p className="text-xs text-text-muted mb-1 font-mono">{timestamp}</p>
      <div
        className="text-xs font-mono text-text-secondary"
        style={{ lineHeight: `${LINE_HEIGHT}px` }}
      >
        {lines.map((line, i) => (
          <div
            key={i}
            className="flex w-full"
            style={{ overflow: "hidden", whiteSpace: "nowrap" }}
          >
            {line.fragments.map((frag, j) => (
              <span
                key={j}
                className={frag.className}
                style={{
                  marginLeft: frag.gapBefore > 0 ? `${frag.gapBefore}px` : undefined,
                  ...(frag.color
                    ? {
                        background: frag.color + "18",
                        color: frag.color,
                      }
                    : {}),
                }}
              >
                {frag.text}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
