import { useMemo, useRef } from "react";
import { prepare, layout } from "@chenglou/pretext";

interface BubbleLayoutResult {
  height: number;
  lineCount: number;
}

const MIN_HEIGHT = 20;

export function useBubbleLayout(
  text: string,
  font: string,
  width: number,
  lineHeight: number
): BubbleLayoutResult {
  const prepared = useMemo(() => {
    if (!text) return null;
    try {
      return prepare(text, font, { whiteSpace: "pre-wrap" });
    } catch {
      return null;
    }
  }, [text, font]);

  const prevResult = useRef<BubbleLayoutResult>({ height: MIN_HEIGHT, lineCount: 1 });

  const result = useMemo(() => {
    if (!prepared || width <= 0) {
      return { height: MIN_HEIGHT, lineCount: 1 };
    }
    try {
      const { height, lineCount } = layout(prepared, width, lineHeight);
      const clamped = {
        height: Math.max(MIN_HEIGHT, height),
        lineCount: Math.max(1, lineCount),
      };
      prevResult.current = clamped;
      return clamped;
    } catch {
      return prevResult.current;
    }
  }, [prepared, width, lineHeight]);

  return result;
}
