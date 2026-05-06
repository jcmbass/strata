import { useState, useCallback, useRef, memo } from "react";
import { useTextReflow } from "../../pretext";
import type { ShapeRect } from "../../pretext";
import { useCanvasState } from "../../context/CanvasContext";

interface TextReflowCardProps {
  onUnmount?: () => void;
}

const LOREM = "The deployment pipeline orchestrates a sequence of automated steps — from source checkout through unit tests, integration tests, security scans, and finally a rolling deployment to the production cluster. Each stage gates on the previous one. If any stage fails, the pipeline halts and notifies the on-call engineer via Slack. The entire flow is defined as code in the repository, making it auditable, repeatable, and reviewable just like any other change.";

const AI_SHAPE_SIZE = 64;
const MIN_DRAG_Y = 20;

export const TextReflowCard = memo(function TextReflowCard({
  onUnmount,
}: TextReflowCardProps) {
  const { viewport } = useCanvasState();
  const [shapePos, setShapePos] = useState({ x: 180, y: 60 });
  const isDragging = useRef(false);
  const dragStart = useRef({ x: 0, y: 0 });
  const shapeStart = useRef({ x: 0, y: 0 });

  const containerWidth = 420;
  const lineHeight = 22;
  const paddingX = 32;
  const paddingTop = 30;

  const shape: ShapeRect = {
    top: shapePos.y,
    bottom: shapePos.y + AI_SHAPE_SIZE,
    left: shapePos.x,
  };

  const lines = useTextReflow(
    LOREM,
    "14px var(--font-sans)",
    containerWidth - paddingX * 2,
    shape,
    lineHeight
  );

  const onShapePointerDown = useCallback((e: React.PointerEvent) => {
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    isDragging.current = true;
    dragStart.current = { x: e.clientX, y: e.clientY };
    shapeStart.current = { x: shapePos.x, y: shapePos.y };
  }, [shapePos]);

  const onShapePointerMove = useCallback((e: React.PointerEvent) => {
    if (!isDragging.current) return;
    const dx = (e.clientX - dragStart.current.x) / viewport.scale;
    const dy = (e.clientY - dragStart.current.y) / viewport.scale;
    setShapePos({
      x: Math.max(0, shapeStart.current.x + dx),
      y: Math.max(MIN_DRAG_Y, shapeStart.current.y + dy),
    });
  }, [viewport.scale]);

  const onShapePointerUp = useCallback((e: React.PointerEvent) => {
    if (isDragging.current) {
      isDragging.current = false;
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    }
  }, []);

  return (
    <div
      className="absolute rounded-xl border border-card-border bg-card-bg shadow-lg"
      style={{ left: 440, top: 80, width: containerWidth }}
      role="region"
      aria-label="Text reflow demo — drag the AI model icon to see text flow around it"
    >
      <div className="rounded-t-xl border-b border-card-border bg-canvas-elevated px-4 py-2.5">
        <span className="text-sm font-medium text-text-primary">
          Text Reflow Demo
        </span>
        <span className="ml-2 text-xs text-text-muted">
          Drag the AI icon — text reflows via Pretext layoutNextLineRange()
        </span>
        <button
          className="absolute right-3 top-2 text-text-muted hover:text-text-primary text-sm"
          onClick={onUnmount}
          aria-label="Remove reflow card"
        >
          ×
        </button>
      </div>

      <div
        className="relative p-8 text-sm text-text-secondary leading-[22px]"
        style={{ height: lines.length * lineHeight + paddingTop * 2 + AI_SHAPE_SIZE }}
      >
        <div
          className="absolute flex items-center justify-center rounded-xl border border-accent/30 bg-accent-glow cursor-grab active:cursor-grabbing"
          style={{
            left: shapePos.x + paddingX,
            top: shapePos.y + paddingTop,
            width: AI_SHAPE_SIZE,
            height: AI_SHAPE_SIZE,
          }}
          onPointerDown={onShapePointerDown}
          onPointerMove={onShapePointerMove}
          onPointerUp={onShapePointerUp}
          aria-label="Draggable AI model shape. Drag me to see text reflow."
          role="img"
        >
          <span className="text-2xl select-none">🧠</span>
        </div>

        {lines.map((line, i) => (
          <p
            key={i}
            className={
              shapePos.x > 0 &&
              i * lineHeight + paddingTop >= shapePos.y &&
              i * lineHeight + paddingTop < shapePos.y + AI_SHAPE_SIZE
                ? ""
                : ""
            }
            style={{
              paddingLeft: paddingX,
              width: containerWidth,
              paddingRight:
                shapePos.x > 0 &&
                i * lineHeight + paddingTop >= shapePos.y &&
                i * lineHeight + paddingTop < shapePos.y + AI_SHAPE_SIZE
                  ? containerWidth - paddingX - shapePos.x + 8
                  : paddingX,
            }}
          >
            {line.text}
          </p>
        ))}
      </div>

      <div className="border-t border-card-border px-4 py-2">
        <p className="text-xs text-text-muted">
          {lines.length} lines reflowed — powered by Pretext
        </p>
      </div>
    </div>
  );
});
