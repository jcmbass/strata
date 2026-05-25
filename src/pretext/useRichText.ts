import { useMemo } from "react";
import {
  prepareRichInline,
  walkRichInlineLineRanges,
  materializeRichInlineLineRange,
} from "@chenglou/pretext/rich-inline";
import type { RichInlineSpec } from "../types";

export interface RichTextFragment {
  text: string;
  className: string;
  gapBefore: number;
  color?: string;
}

export interface RichTextLine {
  fragments: RichTextFragment[];
}

const BODY_FONT = '400 14px var(--font-sans)';
const CODE_FONT = '600 13px var(--font-mono)';
const LINK_FONT = '500 14px var(--font-sans)';
const CHIP_FONT = '600 12px var(--font-sans)';
const CHIP_EXTRA_WIDTH = 16; // padding + border chrome

function specToRichInlineItem(spec: RichInlineSpec) {
  switch (spec.kind) {
    case "text":
      return { text: spec.text, font: BODY_FONT };
    case "code":
      return { text: spec.text, font: CODE_FONT, extraWidth: 8 };
    case "link":
      return { text: spec.text, font: LINK_FONT };
    case "chip":
      return {
        text: spec.text,
        font: CHIP_FONT,
        break: "never" as const,
        extraWidth: CHIP_EXTRA_WIDTH,
      };
  }
}

function classNameForSpec(spec: RichInlineSpec): string {
  switch (spec.kind) {
    case "text":
      return "frag frag--body";
    case "code":
      return "frag frag--code";
    case "link":
      return "frag frag--link";
    case "chip":
      return "frag frag--chip";
  }
}

export function useRichText(
  specs: RichInlineSpec[],
  containerWidth: number,
  lineHeight: number
): { lines: RichTextLine[]; totalHeight: number } {
  const prepared = useMemo(() => {
    if (specs.length === 0) return null;
    try {
      return prepareRichInline(specs.map(specToRichInlineItem));
    } catch {
      return null;
    }
  }, [specs]);

  return useMemo(() => {
    if (!prepared || containerWidth <= 0) {
      return { lines: [], totalHeight: 0 };
    }
    try {
      const lines: RichTextLine[] = [];
      walkRichInlineLineRanges(prepared, containerWidth, (range) => {
        const line = materializeRichInlineLineRange(prepared, range);
        lines.push({
          fragments: line.fragments.map((fragment) => {
            const spec = specs[fragment.itemIndex];
            return {
              text: fragment.text,
              className: classNameForSpec(spec),
              gapBefore: fragment.gapBefore,
              color: spec.kind === "chip" ? spec.color : undefined,
            };
          }),
        });
      });
      const totalHeight =
        lines.length === 0 ? 0 : lines.length * lineHeight;
      return { lines, totalHeight };
    } catch {
      return { lines: [], totalHeight: 0 };
    }
  }, [prepared, containerWidth, lineHeight, specs]);
}
