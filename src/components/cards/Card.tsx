import { memo, useCallback, useMemo } from "react";
import type { CardData } from "../../types";
import { useDrag } from "../../hooks/useDrag";
import { useResize } from "../../hooks/useResize";
import { useCanvasDispatch, useCanvasState } from "../../context/CanvasContext";
import { RichLabelChips } from "./RichLabelChips";

interface CardProps {
  card: CardData;
}

const CHIP_AREA_HEIGHT = 56;

export const Card = memo(function Card({ card }: CardProps) {
  const dispatch = useCanvasDispatch();
  const { viewport } = useCanvasState();
  const { id, position, size, title, content, serviceIcons, connectedTo } = card;

  const handleDragEnd = useCallback(
    (pos: { x: number; y: number }) => {
      dispatch({ type: "MOVE_CARD", id, position: pos });
    },
    [dispatch, id]
  );

  const handleResize = useCallback(
    (newSize: { width: number; height: number }, newPos: { x: number; y: number }) => {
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

  return (
    <div
      className="absolute rounded-xl border border-card-border bg-card-bg shadow-lg"
      style={{
        left: position.x,
        top: position.y,
        width: size.width,
        height: size.height,
      }}
      role="region"
      aria-label={`${title} card. ${connectedTo.length} connections.`}
    >
      <div
        className="flex items-center gap-2 rounded-t-xl border-b border-card-border bg-canvas-elevated px-4 py-2.5 cursor-grab active:cursor-grabbing"
        onPointerDown={(e) => drag.onPointerDown(e, position)}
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

      <div
        className="p-4 text-sm text-text-secondary leading-relaxed select-none overflow-hidden"
      >
        <p className="mb-3">{content}</p>

        <div className="border-t border-card-border/50 pt-3">
          <p className="text-xs text-text-muted mb-2 font-medium">Connected Services (Pretext RichInline)</p>
          <RichLabelChips icons={serviceIcons} containerWidth={chipWidth} />
        </div>
      </div>

      {["nw", "ne", "sw", "se"].map((corner) => (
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
            resize.onPointerDown(e, corner as "nw" | "ne" | "sw" | "se", size, position)
          }
          onPointerMove={resize.onPointerMove}
          onPointerUp={resize.onPointerUp}
        />
      ))}
    </div>
  );
});
