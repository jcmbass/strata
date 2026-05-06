import { createContext, useContext, useReducer, type ReactNode, type Dispatch } from "react";
import type { CanvasState, Position, CardData, Connection } from "../types";

type CanvasAction =
  | { type: "SET_VIEWPORT_OFFSET"; offset: Position }
  | { type: "SET_VIEWPORT_SCALE"; scale: number }
  | { type: "ADD_CARD"; card: CardData }
  | { type: "MOVE_CARD"; id: string; position: Position }
  | { type: "RESIZE_CARD"; id: string; size: { width: number; height: number } }
  | { type: "DELETE_CARD"; id: string }
  | { type: "ADD_CONNECTION"; connection: Connection }
  | { type: "REMOVE_CONNECTION"; id: string }
  | { type: "SELECT_CARD"; id: string | null }
  | { type: "SHOW_TOOLBAR"; position: Position }
  | { type: "HIDE_TOOLBAR" };

const initialState: CanvasState = {
  cards: [],
  connections: [],
  viewport: { offset: { x: 0, y: 0 }, scale: 1 },
  selectedCardId: null,
  toolbarPosition: null,
  toolbarVisible: false,
};

function canvasReducer(state: CanvasState, action: CanvasAction): CanvasState {
  switch (action.type) {
    case "SET_VIEWPORT_OFFSET":
      return { ...state, viewport: { ...state.viewport, offset: action.offset } };
    case "SET_VIEWPORT_SCALE":
      return { ...state, viewport: { ...state.viewport, scale: action.scale } };
    case "ADD_CARD":
      return { ...state, cards: [...state.cards, action.card] };
    case "MOVE_CARD":
      return {
        ...state,
        cards: state.cards.map((c) =>
          c.id === action.id ? { ...c, position: action.position } : c
        ),
      };
    case "RESIZE_CARD":
      return {
        ...state,
        cards: state.cards.map((c) =>
          c.id === action.id ? { ...c, size: action.size } : c
        ),
      };
    case "DELETE_CARD":
      return {
        ...state,
        cards: state.cards.filter((c) => c.id !== action.id),
        connections: state.connections.filter(
          (conn) => conn.fromCardId !== action.id && conn.toCardId !== action.id
        ),
        selectedCardId:
          state.selectedCardId === action.id ? null : state.selectedCardId,
      };
    case "ADD_CONNECTION":
      return { ...state, connections: [...state.connections, action.connection] };
    case "REMOVE_CONNECTION":
      return {
        ...state,
        connections: state.connections.filter((c) => c.id !== action.id),
      };
    case "SELECT_CARD":
      return { ...state, selectedCardId: action.id };
    case "SHOW_TOOLBAR":
      return {
        ...state,
        toolbarPosition: action.position,
        toolbarVisible: true,
      };
    case "HIDE_TOOLBAR":
      return { ...state, toolbarVisible: false };
    default:
      return state;
  }
}

const CanvasCtx = createContext<CanvasState | null>(null);
const CanvasDispatchCtx = createContext<Dispatch<CanvasAction> | null>(null);

export function CanvasProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(canvasReducer, initialState);

  return (
    <CanvasCtx value={state}>
      <CanvasDispatchCtx value={dispatch}>{children}</CanvasDispatchCtx>
    </CanvasCtx>
  );
}

export function useCanvasState() {
  const ctx = useContext(CanvasCtx);
  if (!ctx) throw new Error("useCanvasState must be used within CanvasProvider");
  return ctx;
}

export function useCanvasDispatch() {
  const ctx = useContext(CanvasDispatchCtx);
  if (!ctx) throw new Error("useCanvasDispatch must be used within CanvasProvider");
  return ctx;
}
