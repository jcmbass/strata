import { memo, useMemo } from "react";
import { useCanvasState } from "../../context/CanvasContext";
import type { CardData, Connection } from "../../types";

function getCardCenter(card: CardData): { x: number; y: number } {
  return {
    x: card.position.x + card.size.width / 2,
    y: card.position.y + card.size.height / 2,
  };
}

function getEdgePoint(
  from: { x: number; y: number },
  to: { x: number; y: number },
  card: CardData
): { x: number; y: number } {
  const cx = card.position.x + card.size.width / 2;
  const cy = card.position.y + card.size.height / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;

  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return { x: cx, y: cy };

  const hw = card.size.width / 2;
  const hh = card.size.height / 2;

  const scaleX = dx !== 0 ? hw / Math.abs(dx) : Infinity;
  const scaleY = dy !== 0 ? hh / Math.abs(dy) : Infinity;
  const scale = Math.min(scaleX, scaleY);

  return {
    x: cx + dx * scale,
    y: cy + dy * scale,
  };
}

export const ConnectorLines = memo(function ConnectorLines() {
  const { cards, connections, selectedCardId } = useCanvasState();

  const lines = useMemo(() => {
    return connections
      .map((conn) => {
        const from = cards.find((c) => c.id === conn.fromCardId);
        const to = cards.find((c) => c.id === conn.toCardId);
        if (!from || !to) return null;

        const fromCenter = getCardCenter(from);
        const toCenter = getCardCenter(to);
        const start = getEdgePoint(fromCenter, toCenter, from);
        const end = getEdgePoint(toCenter, fromCenter, to);

        return { conn, start, end };
      })
      .filter(Boolean) as {
      conn: Connection;
      start: { x: number; y: number };
      end: { x: number; y: number };
    }[];
  }, [cards, connections]);

  return (
    <svg
      className="absolute inset-0 pointer-events-none select-none"
      style={{ overflow: "visible", width: 1, height: 1 }}
      aria-hidden="true"
    >
      {lines.map(({ conn, start, end }) => {
        const isSelected =
          selectedCardId === conn.fromCardId ||
          selectedCardId === conn.toCardId;
        return (
          <g key={conn.id}>
            <line
              x1={start.x}
              y1={start.y}
              x2={end.x}
              y2={end.y}
              stroke={isSelected ? "var(--color-connector-active)" : "var(--color-connector)"}
              strokeWidth={isSelected ? 2 : 1}
              strokeDasharray={isSelected ? "none" : "4 3"}
              className="transition-colors"
            />
            <circle
              cx={start.x}
              cy={start.y}
              r={3}
              fill="var(--color-connector)"
              className={isSelected ? "fill-accent" : ""}
            />
            <circle
              cx={end.x}
              cy={end.y}
              r={3}
              fill="var(--color-connector)"
              className={isSelected ? "fill-accent" : ""}
            />
          </g>
        );
      })}
    </svg>
  );
});
