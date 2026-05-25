import { useMemo } from "react";
import {
  prepareWithSegments,
  layoutNextLine,
  type LayoutCursor,
} from "@chenglou/pretext";

export interface PositionedLine {
  x: number;
  y: number;
  width: number;
  text: string;
}

export interface CircleObstacle {
  cx: number;
  cy: number;
  r: number;
  hPad: number;
  vPad: number;
}

interface Interval {
  left: number;
  right: number;
}

function circleIntervalForBand(
  cx: number,
  cy: number,
  r: number,
  bandTop: number,
  bandBottom: number,
  hPad: number,
  vPad: number
): Interval | null {
  const top = bandTop - vPad;
  const bottom = bandBottom + vPad;
  if (top >= cy + r || bottom <= cy - r) return null;
  const minDy =
    cy >= top && cy <= bottom
      ? 0
      : cy < top
        ? top - cy
        : cy - bottom;
  if (minDy >= r) return null;
  const maxDx = Math.sqrt(r * r - minDy * minDy);
  return { left: cx - maxDx - hPad, right: cx + maxDx + hPad };
}

function carveTextLineSlots(
  base: Interval,
  blocked: Interval[],
  minSlotWidth: number = 30
): Interval[] {
  let slots = [base];
  for (const interval of blocked) {
    const next: Interval[] = [];
    for (const slot of slots) {
      if (interval.right <= slot.left || interval.left >= slot.right) {
        next.push(slot);
        continue;
      }
      if (interval.left > slot.left)
        next.push({ left: slot.left, right: interval.left });
      if (interval.right < slot.right)
        next.push({ left: interval.right, right: slot.right });
    }
    slots = next;
  }
  return slots.filter((slot) => slot.right - slot.left >= minSlotWidth);
}

export function useTextReflow(
  text: string,
  font: string,
  containerWidth: number,
  lineHeight: number,
  obstacles: CircleObstacle[]
): PositionedLine[] {
  const prepared = useMemo(() => {
    if (!text) return null;
    try {
      return prepareWithSegments(text, font);
    } catch {
      return null;
    }
  }, [text, font]);

  return useMemo(() => {
    if (!prepared || containerWidth <= 0) return [];

    try {
      const lines: PositionedLine[] = [];
      let cursor: LayoutCursor = { segmentIndex: 0, graphemeIndex: 0 };
      let y = 0;
      let textExhausted = false;

      while (!textExhausted) {
        const bandTop = y;
        const bandBottom = y + lineHeight;
        const blocked: Interval[] = [];

        for (const obstacle of obstacles) {
          const interval = circleIntervalForBand(
            obstacle.cx,
            obstacle.cy,
            obstacle.r,
            bandTop,
            bandBottom,
            obstacle.hPad,
            obstacle.vPad
          );
          if (interval !== null) blocked.push(interval);
        }

        const slots = carveTextLineSlots(
          { left: 0, right: containerWidth },
          blocked
        );

        if (slots.length === 0) {
          // No space available, skip this line
          y += lineHeight;
          continue;
        }

        // Sort slots left to right for natural reading order
        const orderedSlots = [...slots].sort((a, b) => a.left - b.left);

        for (const slot of orderedSlots) {
          const slotWidth = slot.right - slot.left;
          const line = layoutNextLine(prepared, cursor, slotWidth);
          if (line === null) {
            textExhausted = true;
            break;
          }
          lines.push({
            x: Math.round(slot.left),
            y: Math.round(y),
            width: line.width,
            text: line.text,
          });
          cursor = line.end;
        }

        y += lineHeight;
      }

      return lines;
    } catch {
      return [];
    }
  }, [prepared, containerWidth, lineHeight, obstacles]);
}
