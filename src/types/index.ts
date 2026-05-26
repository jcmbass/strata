export interface Position {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export type RichInlineSpec =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string }
  | { kind: "chip"; text: string; color: string };

export type TechKey =
  | "github"
  | "npm"
  | "vite"
  | "webpack"
  | "vitest"
  | "eslint"
  | "docker"
  | "kubernetes"
  | "prometheus"
  | "terminal";

export type RunState = "idle" | "running" | "success" | "failed";

export interface CardData {
  id: string;
  position: Position;
  size: Size;
  title: string;
  content: RichInlineSpec[];
  serviceIcons: ServiceIcon[];
  connectedTo: string[];
  tech?: TechKey;
  runState?: RunState;
  runDurationMs?: number;
}

export interface ServiceIcon {
  id: string;
  name: string;
  label: string;
  color: string;
}

export interface Connection {
  id: string;
  fromCardId: string;
  toCardId: string;
}

export interface CanvasViewport {
  offset: Position;
  scale: number;
}

export type ToolbarAction = "add-card" | "connect" | "ai-run" | "delete";

export interface CanvasState {
  cards: CardData[];
  connections: Connection[];
  viewport: CanvasViewport;
  selectedCardId: string | null;
  connectingFromId: string | null;
  toolbarPosition: Position | null;
  toolbarVisible: boolean;
  /** Card IDs in the next pipeline wave (transient UI hint while a run is in flight). */
  queuedCardIds: string[];
}
