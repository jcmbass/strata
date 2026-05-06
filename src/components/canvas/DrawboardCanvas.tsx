import { useState } from "react";
import { useCanvasControls } from "../../hooks/useCanvasControls";
import { useCanvasState } from "../../context/CanvasContext";
import { Card } from "../cards/Card";
import { TextReflowCard } from "../text-reflow/TextReflowCard";
import { ConnectorLines } from "../connectors/ConnectorLines";

export function DrawboardCanvas() {
  const { cards } = useCanvasState();
  const [showReflow, setShowReflow] = useState(true);
  const { canvasTransform, handlers } = useCanvasControls();

  return (
    <div
      className="absolute inset-0 bg-canvas outline-none"
      tabIndex={-1}
      role="application"
      aria-label="Strata workflow canvas. Middle-click or press Space+drag to pan. Scroll to zoom. Right-click for toolbar."
      {...handlers}
    >
      <svg className="absolute inset-0 pointer-events-none" aria-hidden="true">
        <defs>
          <pattern
            id="grid"
            width="32"
            height="32"
            patternUnits="userSpaceOnUse"
            patternTransform={canvasTransform}
          >
            <circle cx="0" cy="0" r="0.5" className="fill-zinc-800" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#grid)" />
      </svg>

      <div
        className="absolute top-0 left-0 w-0 h-0"
        style={{ transform: canvasTransform, transformOrigin: "0 0" }}
      >
        <ConnectorLines />

        {cards.map((card) => (
          <Card key={card.id} card={card} />
        ))}

        {showReflow && (
          <TextReflowCard onUnmount={() => setShowReflow(false)} />
        )}

        {cards.length === 0 && !showReflow && (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-center select-none">
            <p className="text-text-muted text-sm">Right-click to add a card</p>
          </div>
        )}
      </div>
    </div>
  );
}
