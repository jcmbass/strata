import { memo, useCallback, useMemo, useRef } from "react";
import type { CardData } from "../../types";
import { useDrag } from "../../hooks/useDrag";
import { useResize } from "../../hooks/useResize";
import { useCanvasDispatch, useCanvasState } from "../../context/CanvasContext";
import { RichLabelChips } from "./RichLabelChips";
import { useRichText } from "../../pretext";
import { generateId } from "../../utils/id";

interface CardProps {
  card: CardData;
}

const LINE_HEIGHT = 22;
const PADDING = 16;

export const Card = memo(function Card({ card }: CardProps) {
  const dispatch = useCanvasDispatch();
  const { viewport, selectedCardId, connectingFromId } = useCanvasState();
  const { id, position, size, title, content, serviceIcons, connectedTo } = card;

  const dragStartPos = useRef(position);

  const handleDragEnd = useCallback(
    (pos: { x: number; y: number }) => {
      dispatch({ type: "MOVE_CARD", id, position: pos });
    },
    [dispatch, id]
  );

  const handleResize = useCallback(
    (
      newSize: { width: number; height: number },
      newPos: { x: number; y: number }
    ) => {
      dispatch({
        type: "RESIZE_CARD",
        id,
        size: newSize,
      });
      dispatch({ type: "MOVE_CARD", id, position: newPos });
    },
    [dispatch, id]
  );

  const drag = useDrag(handleDragEnd, viewport.scale);
  const resize = useResize(handleResize, viewport.scale);

  const chipWidth = useMemo(() => size.width - 32, [size.width]);
  const bodyWidth = useMemo(() => size.width - PADDING * 2, [size.width]);
  const { lines } = useRichText(content, bodyWidth, LINE_HEIGHT);
  const contentHeight = lines.length * LINE_HEIGHT;

  const isSelected = selectedCardId === id;
  const isConnectingFrom = connectingFromId === id;
  const isConnectingTarget =
    connectingFromId !== null &&
    connectingFromId !== id;

  const trySelectOrConnect = useCallback(() => {
    if (connectingFromId) {
      if (connectingFromId !== id) {
        dispatch({
          type: "ADD_CONNECTION",
          connection: {
            id: generateId(),
            fromCardId: connectingFromId,
            toCardId: id,
          },
        });
        dispatch({ type: "CANCEL_CONNECTING" });
      }
    } else {
      dispatch({ type: "SELECT_CARD", id });
    }
  }, [connectingFromId, dispatch, id]);

  const onHeaderPointerDown = useCallback(
    (e: React.PointerEvent) => {
      dragStartPos.current = position;
      drag.onPointerDown(e, position);
    },
    [drag, position]
  );

  const handleCardClick = useCallback(
    (e: React.MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('[role="slider"]')) return;

      // If the card moved since pointerdown, it was a drag — ignore click
      if (
        position.x !== dragStartPos.current.x ||
        position.y !== dragStartPos.current.y
      ) {
        return;
      }

      trySelectOrConnect();
    },
    [position, trySelectOrConnect]
  );

  return (
    <div
      className={`absolute rounded-xl border shadow-lg overflow-hidden transition-colors ${
        isSelected
          ? "border-accent bg-card-bg"
          : isConnectingFrom
          ? "border-success bg-card-bg ring-2 ring-success/40"
          : isConnectingTarget
          ? "border-accent/60 bg-card-bg cursor-crosshair"
          : "border-card-border bg-card-bg"
      }`}
      style={{
        left: position.x,
        top: position.y,
        width: size.width,
        height: size.height,
        animation: "card-appear 0.22s ease-out both",
      }}
      role="region"
      aria-label={`${title} card. ${connectedTo.length} connections.`}
      onClick={handleCardClick}
    >
      <div
        className="flex items-center gap-2 rounded-t-xl border-b border-card-border bg-canvas-elevated px-4 py-2.5 cursor-grab active:cursor-grabbing"
        onPointerDown={onHeaderPointerDown}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        role="heading"
        aria-level={3}
      >
        <div className="flex-1 text-sm font-medium text-text-primary select-none">
          {title}
        </div>
        <div className="flex gap-1.5">
          {serviceIcons.slice(0, 2).map((si) => (
            <span
              key={si.id}
              className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium"
              style={{ background: si.color + "18", color: si.color }}
            >
              {si.name}
            </span>
          ))}
        </div>
      </div>

      <div className="p-4 select-none overflow-hidden">
        <div
          className="text-sm text-text-secondary"
          style={{ lineHeight: `${LINE_HEIGHT}px`, minHeight: contentHeight }}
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

        <div className="border-t border-card-border/50 pt-3 mt-3">
          <p className="text-xs text-text-muted mb-2 font-medium">Connected Services (Pretext RichInline)</p>
          <RichLabelChips icons={serviceIcons} containerWidth={chipWidth} />
        </div>
      </div>

      {(["nw", "ne", "sw", "se"] as const).map((corner) => (
        <div
          key={corner}
          className={`absolute h-3 w-3 rounded-sm border border-card-border bg-card-bg hover:border-accent hover:bg-accent transition-colors cursor-${corner}-resize`}
          style={
            corner === "nw" || corner === "ne"
              ? { top: -4, [corner === "nw" ? "left" : "right"]: -4 }
              : { bottom: -4, [corner === "sw" ? "left" : "right"]: -4 }
          }
          aria-label={`Resize from ${corner} corner`}
          role="slider"
          tabIndex={-1}
          onPointerDown={(e) =>
            resize.onPointerDown(
              e,
              corner as "nw" | "ne" | "sw" | "se",
              size,
              position
            )
          }
          onPointerMove={resize.onPointerMove}
          onPointerUp={resize.onPointerUp}
        />
      ))}
    </div>
  );
});
