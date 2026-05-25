import { useMemo } from "react";
import {
  prepareRichInline,
  walkRichInlineLineRanges,
  materializeRichInlineLineRange,
} from "@chenglou/pretext/rich-inline";

export interface RichLabelItem {
  text: string;
  font: string;
  break?: "never";
  extraWidth?: number;
}

export interface RichLabelFragment {
  text: string;
  itemIndex: number;
  font: string;
}

export interface RichLabelLine {
  fragments: RichLabelFragment[];
}

export function useRichLabels(
  items: RichLabelItem[],
  containerWidth: number
): RichLabelLine[] {
  return useMemo(() => {
    if (items.length === 0 || containerWidth <= 0) return [];
    try {
      const prepared = prepareRichInline(
        items as Parameters<typeof prepareRichInline>[0]
      );
      const lines: RichLabelLine[] = [];

      walkRichInlineLineRanges(prepared, containerWidth, (range) => {
        const line = materializeRichInlineLineRange(prepared, range);
        lines.push({
          fragments: line.fragments.map((fragment) => ({
            text: fragment.text,
            itemIndex: fragment.itemIndex,
            font: items[fragment.itemIndex].font,
          })),
        });
      });

      return lines;
    } catch {
      return [];
    }
  }, [items, containerWidth]);
}
