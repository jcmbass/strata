import { useMemo } from "react";
import {
  prepareWithSegments,
  layoutNextLineRange,
  materializeLineRange,
} from "@chenglou/pretext";

export interface TextLine {
  text: string;
  width: number;
}

export interface ShapeRect {
  top: number;
  bottom: number;
  left: number;
}

export function useTextReflow(
  text: string,
  font: string,
  containerWidth: number,
  shape: ShapeRect | null,
  lineHeight: number
): TextLine[] {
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
      const lines: TextLine[] = [];
      let cursor = { segmentIndex: 0, graphemeIndex: 0 };
      let y = 0;

      while (true) {
        const inShape =
          shape && y >= shape.top && y < shape.bottom;
        const lineWidth = inShape ? containerWidth - shape.left : containerWidth;

        const range = layoutNextLineRange(prepared, cursor, Math.max(1, lineWidth));
        if (!range) break;

        const line = materializeLineRange(prepared, range);
        lines.push({ text: line.text, width: lineWidth });

        cursor = range.end;
        y += lineHeight;
      }

      return lines;
    } catch {
      return [];
    }
  }, [prepared, containerWidth, shape, lineHeight]);
}
