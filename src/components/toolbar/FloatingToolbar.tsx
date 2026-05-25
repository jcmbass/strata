import { useEffect, useCallback } from "react";
import { useCanvasState, useCanvasDispatch } from "../../context/CanvasContext";
import { generateId } from "../../utils/id";
import type { ToolbarAction, CardData, ServiceIcon, RichInlineSpec } from "../../types";

const ACTIONS: { action: ToolbarAction; label: string; shortcut: string }[] = [
  { action: "add-card", label: "Add Card", shortcut: "A" },
  { action: "connect", label: "Connect", shortcut: "C" },
  { action: "ai-run", label: "AI Run", shortcut: "R" },
  { action: "delete", label: "Delete", shortcut: "Del" },
];

const SAMPLE_ICONS: ServiceIcon[] = [
  { id: "gdrive", name: "Google Drive", label: "Drive", color: "#22c55e" },
  { id: "gh-actions", name: "GitHub Actions", label: "Actions", color: "#a855f7" },
  { id: "ms365", name: "Microsoft 365", label: "M365", color: "#3b82f6" },
  { id: "openai", name: "OpenAI API", label: "GPT-4o", color: "#f59e0b" },
  { id: "slack", name: "Slack", label: "Slack", color: "#ef4444" },
];

const SAMPLE_CONTENTS: RichInlineSpec[][] = [
  [
    { kind: "text", text: "Triggers a deployment workflow across " },
    { kind: "code", text: "staging" },
    { kind: "text", text: " and " },
    { kind: "code", text: "production" },
    { kind: "text", text: " environments. Uses rolling updates with health checks." },
  ],
  [
    { kind: "text", text: "Runs local or cloud-based inference using " },
    { kind: "code", text: "GPT-4o" },
    { kind: "text", text: " or " },
    { kind: "code", text: "Llama 4" },
    { kind: "text", text: ". Results streamed via Server-Sent Events." },
  ],
  [
    { kind: "text", text: "Syncs file metadata between " },
    { kind: "link", text: "Google Drive" },
    { kind: "text", text: " and local workspace. Detects conflicts and surfaces merge options." },
  ],
  [
    { kind: "text", text: "Executes test suite, type-checks, and publishes artifacts to the container registry on every push to " },
    { kind: "code", text: "main" },
    { kind: "text", text: "." },
  ],
];

function createCard(x: number, y: number): CardData {
  const icons = SAMPLE_ICONS.slice(0, 2 + Math.floor(Math.random() * 3));
  return {
    id: generateId(),
    position: { x, y },
    size: { width: 320, height: 200 },
    title: [
      "Deploy Pipeline",
      "Model Inference",
      "Data Sync",
      "CI/CD Runner",
    ][Math.floor(Math.random() * 4)],
    content: SAMPLE_CONTENTS[Math.floor(Math.random() * SAMPLE_CONTENTS.length)],
    serviceIcons: icons,
    connectedTo: [],
  };
}

export function FloatingToolbar() {
  const { toolbarVisible, toolbarPosition, selectedCardId, viewport } =
    useCanvasState();
  const dispatch = useCanvasDispatch();

  const hide = useCallback(() => {
    dispatch({ type: "HIDE_TOOLBAR" });
  }, [dispatch]);

  useEffect(() => {
    if (!toolbarVisible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toolbarVisible, hide]);

  if (!toolbarVisible || !toolbarPosition) return null;

  const canvasX = (toolbarPosition.x - viewport.offset.x) / viewport.scale;
  const canvasY = (toolbarPosition.y - viewport.offset.y) / viewport.scale;

  const handleAction = (action: ToolbarAction) => {
    if (action === "add-card") {
      dispatch({
        type: "ADD_CARD",
        card: createCard(canvasX - 60, canvasY),
      });
    } else if (action === "connect") {
      if (selectedCardId) {
        dispatch({ type: "START_CONNECTING", fromId: selectedCardId });
      }
    } else if (action === "delete") {
      if (selectedCardId) {
        dispatch({ type: "DELETE_CARD", id: selectedCardId });
      }
    }
    hide();
  };

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={hide} aria-hidden="true" />
      <div
        className="fixed z-50 rounded-lg border border-toolbar-border bg-toolbar-bg/95 py-1.5 shadow-2xl backdrop-blur-sm"
        style={{ left: toolbarPosition.x, top: toolbarPosition.y }}
        role="menu"
        aria-label="Canvas actions"
      >
        {ACTIONS.map(({ action, label, shortcut }) => {
          const disabled =
            (action === "delete" && !selectedCardId) ||
            (action === "connect" && !selectedCardId);
          return (
            <button
              key={action}
              className={`flex w-full items-center gap-3 px-3 py-1.5 text-left text-sm transition-colors ${
                disabled
                  ? "text-text-muted cursor-not-allowed"
                  : "text-text-secondary hover:bg-accent-glow hover:text-text-primary"
              }`}
              role="menuitem"
              disabled={disabled}
              onClick={() => handleAction(action)}
            >
              <span className="flex-1">{label}</span>
              <kbd className="text-xs text-text-muted">{shortcut}</kbd>
            </button>
          );
        })}
      </div>
    </>
  );
}
