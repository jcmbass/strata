import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useAgentContext } from "../../agent/AgentProvider";
import type { AgentLogEntry, AgentStatus } from "../../agent/useAgent";
import { AsciiFlow, type AsciiFlowMood } from "../agent/AscciFlow";
import { usePipelineRunner } from "../canvas/PipelineRunnerContext";

// ---------------------------------------------------------------------------
// Panel resize constants
// ---------------------------------------------------------------------------
const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 260;
const MAX_WIDTH = 540;

// ---------------------------------------------------------------------------
// Log entry grouping
// Pairs tool_call + tool_result by callId into a single "step" render group.
// ---------------------------------------------------------------------------
type RenderGroup =
  | { kind: "message"; entry: AgentLogEntry }
  | { kind: "step"; call: AgentLogEntry; result?: AgentLogEntry };

function groupEntries(log: AgentLogEntry[]): RenderGroup[] {
  const resultsByCallId = new Map<string, AgentLogEntry>();
  for (const e of log) {
    if (e.type === "tool_result" && e.callId) {
      resultsByCallId.set(e.callId, e);
    }
  }

  const groups: RenderGroup[] = [];
  const usedResultIds = new Set<string>();

  for (const entry of log) {
    if (entry.type === "tool_call") {
      const result = entry.callId ? resultsByCallId.get(entry.callId) : undefined;
      if (result) usedResultIds.add(result.id);
      groups.push({ kind: "step", call: entry, result });
    } else if (entry.type === "tool_result" && usedResultIds.has(entry.id)) {
      // Already consumed by its paired tool_call — skip
    } else {
      groups.push({ kind: "message", entry });
    }
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Hint prompts shown on empty state
// ---------------------------------------------------------------------------
const HINTS = [
  "CI/CD pipeline for Node.js",
  "Docker + Kubernetes deploy",
  "GitHub Actions with tests",
];

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function StatusPill({ status }: { status: AgentStatus }) {
  if (status === "idle" || status === "done") return null;
  if (status === "running") {
    return (
      <span className="flex items-center gap-1.5 text-xs text-accent font-medium transition-colors duration-200">
        <span className="size-1.5 rounded-full bg-accent animate-pulse" />
        Running
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 text-xs text-error font-medium transition-colors duration-200">
      <span className="size-1.5 rounded-full bg-error" />
      Error
    </span>
  );
}

function UserBubble({ content, editingCardTitle }: { content: string; editingCardTitle?: string }) {
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-accent/15 border border-accent/25 px-3 py-2">
        <p className="text-sm text-text-primary leading-relaxed whitespace-pre-wrap break-words">
          {content}
        </p>
      </div>
      {editingCardTitle && (
        <span className="text-[10px] text-accent/55 font-medium flex items-center gap-1 px-1">
          <span className="size-1 rounded-full bg-accent/50" />
          Editing: {editingCardTitle}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Markdown component map — defines how each element renders inside .chat-md.
// Defined outside components so the reference is stable across renders.
// ---------------------------------------------------------------------------
const mdComponents: Components = {
  // Headings are downsized for the narrow chat context
  h1: ({ children }) => (
    <p className="text-sm font-bold text-text-primary mt-3 mb-1 first:mt-0">{children}</p>
  ),
  h2: ({ children }) => (
    <p className="text-sm font-bold text-text-primary mt-3 mb-1 first:mt-0">{children}</p>
  ),
  h3: ({ children }) => (
    <p className="text-sm font-semibold text-text-primary mt-2 mb-0.5 first:mt-0">{children}</p>
  ),
  h4: ({ children }) => (
    <p className="text-[11px] font-semibold text-text-muted uppercase tracking-wide mt-2 mb-0.5 first:mt-0">{children}</p>
  ),
  p: ({ children }) => (
    <p className="text-sm text-text-secondary leading-relaxed mb-2 last:mb-0">{children}</p>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-text-primary">{children}</strong>
  ),
  em: ({ children }) => (
    <em className="italic text-text-secondary">{children}</em>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      className="text-accent underline underline-offset-2 hover:text-accent/80 transition-colors"
      target="_blank"
      rel="noreferrer"
    >
      {children}
    </a>
  ),
  code: ({ children, className }) => {
    if (className?.startsWith("language-")) {
      // Inside a fenced code block — styled by the <pre> wrapper
      return <code className="font-mono text-xs text-text-secondary">{children}</code>;
    }
    // Inline code
    return (
      <code className="font-mono text-[0.9em] bg-accent/10 text-accent px-1 py-0.5 rounded">
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <pre className="bg-card-bg border border-card-border rounded-lg p-3 overflow-x-auto my-2 text-xs font-mono">
      {children}
    </pre>
  ),
  ul: ({ children }) => (
    <ul className="list-disc list-inside text-sm text-text-secondary space-y-0.5 mb-2 pl-1 last:mb-0">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal list-inside text-sm text-text-secondary space-y-0.5 mb-2 pl-1 last:mb-0">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  hr: () => <hr className="border-card-border my-3" />,
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-accent/40 pl-3 text-text-muted italic text-sm my-2">
      {children}
    </blockquote>
  ),
  // GFM tables
  table: ({ children }) => (
    <div className="overflow-x-auto my-2">
      <table className="w-full text-xs border-collapse">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead>{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => (
    <tr className="border-b border-card-border/50">{children}</tr>
  ),
  th: ({ children }) => (
    <th className="text-left font-semibold text-text-primary px-2 py-1.5 border-b border-card-border text-[11px] uppercase tracking-wide">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="text-text-secondary px-2 py-1.5 align-top border-b border-card-border/25">
      {children}
    </td>
  ),
};

// Detects JSON-ops content that the fallback parser will absorb into a tool_call.
// We hide it from the chat so the user sees friendly status rows instead of raw JSON.
function looksLikeJsonOps(text: string): boolean {
  const t = text.trimStart();
  return t.startsWith("```") || t.startsWith("{") || /"ops"\s*:/.test(t.slice(0, 200));
}

function AssistantBubble({
  content,
  isStreaming,
  absorbed,
}: {
  content: string;
  isStreaming: boolean;
  /** True when a tool_call has already been synthesized for this content — hide entirely. */
  absorbed: boolean;
}) {
  const isJsonOps = content.length > 0 && looksLikeJsonOps(content);

  // Streaming finished AND ops were absorbed into a StepRow → render nothing
  if (absorbed && !isStreaming) return null;

  return (
    <div className="flex gap-2 items-start">
      <div className="mt-1 flex-shrink-0 size-5 rounded-full bg-accent/15 border border-accent/30 flex items-center justify-center">
        <span className="text-accent" style={{ fontSize: 12 }}>✦</span>
      </div>
      <div className="flex-1 min-w-0 pt-0.5">
        {isJsonOps ? (
          <p className="text-sm text-text-muted italic leading-relaxed flex items-center gap-1.5">
            Designing pipeline
            <span className="flex gap-0.5">
              <span className="size-1 rounded-full bg-text-muted animate-dot-pulse" style={{ animationDelay: "0ms" }} />
              <span className="size-1 rounded-full bg-text-muted animate-dot-pulse" style={{ animationDelay: "120ms" }} />
              <span className="size-1 rounded-full bg-text-muted animate-dot-pulse" style={{ animationDelay: "240ms" }} />
            </span>
          </p>
        ) : content ? (
          <div
            className="chat-md"
            data-streaming={isStreaming ? "" : undefined}
          >
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
              {content}
            </ReactMarkdown>
          </div>
        ) : (
          <span className="text-sm text-text-muted">
            {isStreaming ? (
              <span className="flex gap-0.5 items-center">
                <span className="size-1 rounded-full bg-text-muted animate-dot-pulse" style={{ animationDelay: "0ms" }} />
                <span className="size-1 rounded-full bg-text-muted animate-dot-pulse" style={{ animationDelay: "120ms" }} />
                <span className="size-1 rounded-full bg-text-muted animate-dot-pulse" style={{ animationDelay: "240ms" }} />
              </span>
            ) : null}
          </span>
        )}
      </div>
    </div>
  );
}

function StepRow({ call, result }: { call: AgentLogEntry; result?: AgentLogEntry }) {
  const isGetState = call.toolName === "get_state";
  const isPending = !result;

  return (
    <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-card-bg/40 border border-card-border/40 text-xs font-mono">
      <span className={`flex-shrink-0 text-[11px] ${isGetState ? "text-text-muted" : "text-accent/70"}`}>
        {isGetState ? "⊙" : "⚡"}
      </span>
      <span className="text-text-muted flex-1 truncate">{call.content}</span>
      {isPending ? (
        <span className="flex gap-0.5 flex-shrink-0">
          {[0, 120, 240].map((d) => (
            <span
              key={d}
              className="size-0.5 rounded-full bg-text-muted animate-dot-pulse"
              style={{ animationDelay: `${d}ms` }}
            />
          ))}
        </span>
      ) : (
        <span className={result!.success ? "text-success flex-shrink-0" : "text-error flex-shrink-0"}>
          {result!.success ? "✓" : "✗"}
        </span>
      )}
      {result && result.content && (
        <span className="text-text-muted flex-shrink-0 truncate max-w-[80px]" title={result.content}>
          {result.content}
        </span>
      )}
    </div>
  );
}

function ErrorBubble({ content }: { content: string }) {
  return (
    <div className="rounded-lg border border-error/35 bg-error/8 px-3 py-2">
      <p className="text-xs text-error leading-relaxed">{content}</p>
    </div>
  );
}



// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function ChatPanel() {
  const [panelWidth, setPanelWidth] = useState(DEFAULT_WIDTH);
  const [input, setInput] = useState("");

  const isResizing = useRef(false);
  const startX = useRef(0);
  const startWidth = useRef(DEFAULT_WIDTH);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const { status, log, submit, abort, inputRef, editingCardId, editingCardTitle, setEditingCard } = useAgentContext();
  const { isRunning: pipelineRunning } = usePipelineRunner();

  // Brief celebratory window after a pipeline run finishes, so the face cheers
  // before settling back to its calm smile.
  const [celebrating, setCelebrating] = useState(false);
  const prevPipelineRunning = useRef(false);
  useEffect(() => {
    if (prevPipelineRunning.current && !pipelineRunning) {
      setCelebrating(true);
      const t = setTimeout(() => setCelebrating(false), 3200);
      prevPipelineRunning.current = pipelineRunning;
      return () => clearTimeout(t);
    }
    prevPipelineRunning.current = pipelineRunning;
  }, [pipelineRunning]);

  // Face mood. The agent chatting takes precedence, then the live pipeline run,
  // then the post-run cheer, then the agent's resting status.
  const faceMood: AsciiFlowMood =
    status === "running"
      ? "thinking"
      : pipelineRunning
        ? "excited"
        : celebrating
          ? "happy"
          : status === "error"
            ? "concerned"
            : status === "done"
              ? "happy"
              : "smile";

  // Expose the textarea to the agent context so the command palette can focus it.
  useEffect(() => {
    inputRef.current = textareaRef.current;
    return () => {
      if (inputRef.current === textareaRef.current) inputRef.current = null;
    };
  }, [inputRef]);

  // Auto-scroll to bottom when log updates
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [log]);

  // Auto-resize textarea + toggle overflow so the floating scrollbar only
  // appears when content actually exceeds the max height. With overflow:auto
  // always on, browsers (esp. on Linux) reserve a gutter even when empty.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(el.scrollHeight, 120);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > 120 ? "auto" : "hidden";
  }, [input]);

  // Group log entries for rendering
  const groups = useMemo(() => groupEntries(log), [log]);

  // Is the last assistant entry still being streamed?
  const lastAssistantId = useMemo(() => {
    for (let i = log.length - 1; i >= 0; i--) {
      if (log[i].type === "assistant") return log[i].id;
    }
    return null;
  }, [log]);

  // Panel resize handlers
  const onResizeDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      isResizing.current = true;
      startX.current = e.clientX;
      startWidth.current = panelWidth;
    },
    [panelWidth]
  );

  const onResizeMove = useCallback((e: React.PointerEvent) => {
    if (!isResizing.current) return;
    const next = Math.min(
      MAX_WIDTH,
      Math.max(MIN_WIDTH, startWidth.current + (startX.current - e.clientX))
    );
    setPanelWidth(next);
  }, []);

  const onResizeUp = useCallback((e: React.PointerEvent) => {
    if (isResizing.current) {
      isResizing.current = false;
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    }
  }, []);

  // Input submit
  const handleSubmit = useCallback(() => {
    const msg = input.trim();
    if (!msg || status === "running") return;
    setInput("");
    submit(msg);
  }, [input, status, submit]);

  const handleHint = useCallback(
    (hint: string) => {
      if (status === "running") return;
      submit(hint);
    },
    [status, submit]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSubmit();
      }
      if (e.key === "Escape" && status === "running") {
        abort();
      }
    },
    [handleSubmit, status, abort]
  );

  const canSubmit = input.trim().length > 0 && status !== "running";

  return (
    <aside
      className="absolute right-0 top-0 bottom-0 z-30 flex flex-col border-l border-card-border bg-canvas-elevated/95 backdrop-blur-sm"
      style={{ width: panelWidth }}
      aria-label="Strata Agent chat panel"
    >
      {/* Resize handle. role="separator" + aria-orientation is the standard
          ARIA pattern for a draggable split-pane divider; <hr> is a static
          thematic break and doesn't fit an interactive resizer. */}
      <div
        className="absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-accent/20 transition-colors z-10"
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeUp}
        aria-label="Resize panel"
        // oxlint-disable-next-line react-doctor/prefer-tag-over-role
        role="separator"
        aria-orientation="vertical"
        tabIndex={-1}
      />

      {/* Header */}
      <div className="flex items-center justify-between border-b border-card-border px-4 py-3 flex-shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-text-primary">Agent</span>
          <StatusPill status={status} />
        </div>
        {status === "running" && (
          <button
            type="button"
            onClick={abort}
            className="focus-ring text-xs text-text-muted hover:text-text-primary border border-card-border hover:border-accent/30 rounded-lg px-2 py-1 transition-colors duration-150"
            aria-label="Abort agent"
          >
            ✕ Stop
          </button>
        )}
      </div>

      {/* Agent face — always visible, outside the scroll area */}
      <div className="flex-shrink-0 flex flex-col items-center gap-4 px-5 pt-4 pb-3 text-center border-b border-card-border/20">
        <AsciiFlow mood={faceMood} />
        {groups.length === 0 && (
          <>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-text-primary">Strata Agent</p>
              <p className="text-xs text-text-muted leading-relaxed">
                Describe a pipeline and watch it build on the canvas
              </p>
            </div>
            <div className="flex flex-col gap-1.5 w-full">
              {HINTS.map((hint) => (
                <button
                  key={hint}
                  type="button"
                  onClick={() => handleHint(hint)}
                  className="focus-ring text-left text-xs text-text-muted hover:text-text-secondary border border-card-border hover:border-accent/30 hover:bg-accent/5 rounded-xl px-3 py-2 transition-colors duration-150"
                >
                  {hint}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Message list */}
      <div className="scrollbar-floating flex-1 overflow-y-auto p-3 space-y-3 scroll-smooth">
        {groups.map((group) => {
          if (group.kind === "step") {
            return <StepRow key={group.call.id} call={group.call} result={group.result} />;
          }
          const { entry } = group;
          if (entry.type === "user") {
            return <UserBubble key={entry.id} content={entry.content} editingCardTitle={entry.editingCardTitle} />;
          }
          if (entry.type === "assistant") {
            const isActive = status === "running" && entry.id === lastAssistantId;
            // Was this assistant's JSON content absorbed by an apply_canvas_ops tool_call later in the log?
            const idx = log.findIndex((e) => e.id === entry.id);
            const absorbed = log
              .slice(idx + 1)
              .some((e) => e.type === "tool_call" && e.toolName === "apply_canvas_ops");
            return (
              <AssistantBubble
                key={entry.id}
                content={entry.content}
                isStreaming={isActive}
                absorbed={absorbed}
              />
            );
          }
          if (entry.type === "error") {
            return <ErrorBubble key={entry.id} content={entry.content} />;
          }
          return null;
        })}
        <div ref={bottomRef} />
      </div>

      {/* Input area */}
      <div className="border-t border-card-border p-3 flex-shrink-0">
        {/* Editing card indicator */}
        {editingCardId && editingCardTitle && (
          <div className="flex items-center gap-1.5 mb-2 px-1">
            <span className="text-[11px] font-medium text-accent/70 bg-accent/10 border border-accent/20 rounded-md px-2 py-0.5 flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-accent/60" />
              Editing: {editingCardTitle}
            </span>
            <button
              type="button"
              onClick={() => setEditingCard(null)}
              className="text-text-muted hover:text-text-primary transition-colors text-xs leading-none"
              aria-label="Clear editing card"
            >
              ✕
            </button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={status === "running" ? "Agent is running…" : "Describe a pipeline…"}
            disabled={status === "running"}
            rows={1}
            className="scrollbar-floating focus-ring flex-1 resize-none bg-card-bg border border-card-border rounded-xl px-3 py-2.5 text-sm text-text-primary placeholder:text-text-muted transition-colors duration-150 leading-relaxed disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ maxHeight: 120, overflowY: "hidden" }}
            aria-label="Message input"
          />
          <button
            type="button"
            onClick={status === "running" ? abort : handleSubmit}
            disabled={status !== "running" && !canSubmit}
            className={`focus-ring flex-shrink-0 size-9 rounded-xl flex items-center justify-center transition-colors duration-150 ${status === "running"
              ? "bg-error/20 border border-error/40 text-error hover:bg-error/30"
              : canSubmit
                ? "bg-accent/20 border border-accent/40 text-accent hover:bg-accent/30"
                : "bg-card-bg border border-card-border text-text-muted cursor-not-allowed opacity-40"
              }`}
            aria-label={status === "running" ? "Stop agent" : "Send message"}
          >
            {status === "running" ? (
              <span className="text-xs font-bold">✕</span>
            ) : (
              <span className="text-sm">↑</span>
            )}
          </button>
        </div>
        <p className="text-[10px] text-text-muted mt-1.5 px-1">
          Enter to send · Shift+Enter for newline · Esc to abort
        </p>
      </div>
    </aside>
  );
}
