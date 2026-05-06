import { useState, useCallback, useRef } from "react";
import { useBubbleLayout } from "../../pretext";
import { debounce } from "../../utils/debounce";

interface LogEntry {
  id: string;
  text: string;
  timestamp: string;
}

const SAMPLE_LOGS: LogEntry[] = [
  { id: "1", text: "Build #142 started — triggered by push to main (a3f2c1b)", timestamp: "12:03:01" },
  { id: "2", text: "Installing dependencies... 243 packages in 4.2s", timestamp: "12:03:05" },
  { id: "3", text: "Running type-check... 0 errors found", timestamp: "12:03:12" },
  { id: "4", text: "Running test suite... 847 tests passed, 0 failed", timestamp: "12:03:28" },
  { id: "5", text: "Building production bundle... 1.2MB gzipped", timestamp: "12:03:47" },
  { id: "6", text: "Deploying to production (us-east-1)...", timestamp: "12:03:55" },
  { id: "7", text: "Deploy complete. Health check: 200 OK (142ms)", timestamp: "12:04:02" },
  { id: "8", text: "GPT-4o summary: \"All checks passed. No anomalies detected in telemetry. Ready for traffic.\"", timestamp: "12:04:03" },
];

const DEFAULT_WIDTH = 300;
const MIN_WIDTH = 220;
const MAX_WIDTH = 520;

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
            text={entry.text}
            timestamp={entry.timestamp}
            containerWidth={panelWidth - 48}
          />
        ))}
      </div>

      <div className="border-t border-card-border px-3 py-2">
        <p className="text-xs text-text-muted">
          Heights calculated via Pretext — no DOM reflow
        </p>
      </div>
    </div>
  );
}

function LogBubble({
  text,
  timestamp,
  containerWidth,
}: {
  text: string;
  timestamp: string;
  containerWidth: number;
}) {
  const { height } = useBubbleLayout(
    text,
    "12px var(--font-mono)",
    containerWidth,
    18
  );

  return (
    <div
      className="rounded-lg border border-card-border bg-card-bg/60 px-3 py-2"
      style={{ height: height + 32 }}
    >
      <p className="text-xs text-text-muted mb-1 font-mono">{timestamp}</p>
      <p
        className="text-xs text-text-secondary font-mono leading-[18px]"
        style={{ width: containerWidth }}
      >
        {text}
      </p>
    </div>
  );
}
