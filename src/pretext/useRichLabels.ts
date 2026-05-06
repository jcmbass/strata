import { useMemo } from "react";
import { prepareRichInline, walkRichInlineLineRanges } from "@chenglou/pretext/rich-inline";

export interface RichLabelItem {
  text: string;
  font: string;
  break?: "never";
  extraWidth?: number;
}

export interface RichLabelLine {
  items: {
    text: string;
    itemIndex: number;
    font: string;
  }[];
}

export function useRichLabels(
  items: RichLabelItem[],
  containerWidth: number
): RichLabelLine[] {
  return useMemo(() => {
    if (items.length === 0 || containerWidth <= 0) return [];
    try {
      const prepared = prepareRichInline(items as Parameters<typeof prepareRichInline>[0]);
      const lines: RichLabelLine[] = [];

      walkRichInlineLineRanges(prepared, containerWidth, () => {
        // We collect line count from walk; materialize for full data later
      });

      return lines;
    } catch {
      return [];
    }
  }, [items, containerWidth]);
}
