import { useState, useCallback, useRef, memo, useMemo } from "react";
import { useTextReflow } from "../../pretext";
import type { CircleObstacle } from "../../pretext";
import { useCanvasState } from "../../context/CanvasContext";
import { useDrag } from "../../hooks/useDrag";
import { useResize } from "../../hooks/useResize";

interface TextReflowCardProps {
  onUnmount?: () => void;
}

const LOREM =
  "The deployment pipeline orchestrates a sequence of automated steps — from source checkout through unit tests, integration tests, security scans, and finally a rolling deployment to the production cluster. Each stage gates on the previous one. If any stage fails, the pipeline halts and notifies the on-call engineer via Slack. The entire flow is defined as code in the repository, making it auditable, repeatable, and reviewable just like any other change.";

const ORB_RADIUS = 52;
const HEADER_HEIGHT = 40;
const FOOTER_HEIGHT = 36;
const LINE_HEIGHT = 22;
const PADDING_X = 32;
const PADDING_TOP = 30;

export const TextReflowCard = memo(function TextReflowCard({
  onUnmount,
}: TextReflowCardProps) {
  const { viewport } = useCanvasState();
  const [orbPos, setOrbPos] = useState({ x: 180, y: 80 });
  const [cardPos, setCardPos] = useState({ x: 440, y: 80 });
  const [cardSize, setCardSize] = useState({ width: 420, height: 340 });

  const isDraggingOrb = useRef(false);
  const dragStart = useRef({ x: 0, y: 0 });
  const orbStart = useRef({ x: 0, y: 0 });

  const cardWidth = cardSize.width;
  const textWidth = cardWidth - PADDING_X * 2;

  const obstacles: CircleObstacle[] = useMemo(
    () => [
      {
        cx: orbPos.x + ORB_RADIUS,
        cy: orbPos.y + ORB_RADIUS,
        r: ORB_RADIUS,
        hPad: 12,
        vPad: 4,
      },
    ],
    [orbPos]
  );

  const lines = useTextReflow(
    LOREM,
    "14px var(--font-sans)",
    textWidth,
    LINE_HEIGHT,
    obstacles
  );

  const maxLineY = lines.length > 0 ? Math.max(...lines.map((l) => l.y)) : 0;
  const naturalBodyHeight = maxLineY + LINE_HEIGHT + PADDING_TOP * 2;
  const bodyHeight = Math.max(
    naturalBodyHeight,
    cardSize.height - HEADER_HEIGHT - FOOTER_HEIGHT
  );
  const totalHeight = bodyHeight + HEADER_HEIGHT + FOOTER_HEIGHT;

  const handleCardDragEnd = useCallback(
    (pos: { x: number; y: number }) => {
      setCardPos(pos);
    },
    []
  );

  const handleCardResize = useCallback(
    (
      newSize: { width: number; height: number },
      newPos: { x: number; y: number }
    ) => {
      const newBodyHeight = Math.max(
        naturalBodyHeight,
        newSize.height - HEADER_HEIGHT - FOOTER_HEIGHT
      );
      setCardSize({
        width: newSize.width,
        height: newBodyHeight + HEADER_HEIGHT + FOOTER_HEIGHT,
      });
      setCardPos(newPos);
    },
    [naturalBodyHeight]
  );

  const cardDrag = useDrag(handleCardDragEnd, viewport.scale);
  const cardResize = useResize(handleCardResize, viewport.scale);

  const onOrbPointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.stopPropagation();
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      isDraggingOrb.current = true;
      dragStart.current = { x: e.clientX, y: e.clientY };
      orbStart.current = { x: orbPos.x, y: orbPos.y };
    },
    [orbPos]
  );

  const onOrbPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isDraggingOrb.current) return;
      const dx = (e.clientX - dragStart.current.x) / viewport.scale;
      const dy = (e.clientY - dragStart.current.y) / viewport.scale;
      setOrbPos({
        x: Math.max(
          0,
          Math.min(orbStart.current.x + dx, textWidth - ORB_RADIUS * 2)
        ),
        y: Math.max(
          0,
          Math.min(orbStart.current.y + dy, bodyHeight - PADDING_TOP - ORB_RADIUS * 2)
        ),
      });
    },
    [viewport.scale, textWidth, bodyHeight]
  );

  const onOrbPointerUp = useCallback((e: React.PointerEvent) => {
    if (isDraggingOrb.current) {
      isDraggingOrb.current = false;
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    }
  }, []);

  return (
    <div
      className="absolute rounded-xl border border-card-border bg-card-bg shadow-lg"
      style={{
        left: cardPos.x,
        top: cardPos.y,
        width: cardWidth,
        height: totalHeight,
      }}
      role="region"
      aria-label="Text reflow demo — drag the orb to see text flow around it"
    >
      <div
        className="flex items-center rounded-t-xl border-b border-card-border bg-canvas-elevated px-4 py-2.5 cursor-grab active:cursor-grabbing"
        onPointerDown={(e) => cardDrag.onPointerDown(e, cardPos)}
        onPointerMove={cardDrag.onPointerMove}
        onPointerUp={cardDrag.onPointerUp}
      >
        <div className="flex-1 min-w-0">
          <span className="text-sm font-medium text-text-primary">
            Text Reflow Demo
          </span>
          <span className="ml-2 text-xs text-text-muted">
            Drag the orb — text reflows via Pretext layoutNextLine()
          </span>
        </div>
        <button
          className="text-text-muted hover:text-text-primary text-sm shrink-0"
          onClick={onUnmount}
          aria-label="Remove reflow card"
        >
          ×
        </button>
      </div>

      <div
        className="relative text-sm text-text-secondary leading-[22px] overflow-hidden"
        style={{ height: bodyHeight }}
      >
        {/* Floating orb — visual bounds exactly match the obstacle */}
        <div
          className="absolute rounded-full cursor-grab active:cursor-grabbing"
          style={{
            left: orbPos.x + PADDING_X,
            top: orbPos.y + PADDING_TOP,
            width: ORB_RADIUS * 2,
            height: ORB_RADIUS * 2,
            background:
              "radial-gradient(circle at 30% 30%, rgba(160,190,255,0.9), rgba(100,140,255,0.5) 50%, rgba(60,100,200,0.4) 100%)",
            boxShadow:
              "inset -4px -4px 12px rgba(0,0,0,0.15), inset 4px 4px 12px rgba(255,255,255,0.3), 0 0 40px 8px rgba(100,140,255,0.25), 0 0 80px 24px rgba(100,140,255,0.10)",
          }}
          onPointerDown={onOrbPointerDown}
          onPointerMove={onOrbPointerMove}
          onPointerUp={onOrbPointerUp}
          aria-label="Draggable orb. Drag me to see text reflow."
          role="img"
        />

        {/* Text lines positioned absolutely */}
        {lines.map((line, i) => (
          <div
            key={i}
            className="absolute select-none"
            style={{
              left: line.x + PADDING_X,
              top: line.y + PADDING_TOP,
              width: line.width,
              height: LINE_HEIGHT,
              overflow: "hidden",
              whiteSpace: "nowrap",
              lineHeight: `${LINE_HEIGHT}px`,
            }}
          >
            {line.text}
          </div>
        ))}
      </div>

      <div className="border-t border-card-border px-4 py-2">
        <p className="text-xs text-text-muted">
          {lines.length} lines reflowed — powered by Pretext
        </p>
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
            cardResize.onPointerDown(
              e,
              corner,
              { width: cardWidth, height: totalHeight },
              cardPos
            )
          }
          onPointerMove={cardResize.onPointerMove}
          onPointerUp={cardResize.onPointerUp}
        />
      ))}
    </div>
  );
});
