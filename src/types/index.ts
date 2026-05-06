export interface Position {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface CardData {
  id: string;
  position: Position;
  size: Size;
  title: string;
  content: string;
  serviceIcons: ServiceIcon[];
  connectedTo: string[];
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
  toolbarPosition: Position | null;
  toolbarVisible: boolean;
}
