import { useMemo } from "react";
import { prepareRichInline, walkRichInlineLineRanges, materializeRichInlineLineRange } from "@chenglou/pretext/rich-inline";
import type { ServiceIcon } from "../../types";

interface RichLabelChipsProps {
  icons: ServiceIcon[];
  containerWidth: number;
}

interface ChipFragment {
  text: string;
  itemIndex: number;
  font: string;
  color: string;
}

export function RichLabelChips({ icons, containerWidth }: RichLabelChipsProps) {
  const lines = useMemo(() => {
    if (icons.length === 0 || containerWidth <= 0) return [] as ChipFragment[][];

    const items = icons.map((icon) => ({
      text: icon.label,
      font: `600 12px var(--font-sans)`,
      break: "never" as const,
      extraWidth: 16,
    }));

    const prepared = prepareRichInline(items);
    const result: ChipFragment[][] = [];

    walkRichInlineLineRanges(prepared, containerWidth, (range) => {
      const line = materializeRichInlineLineRange(prepared, range);
      const fragments: ChipFragment[] = [];
      const lineFragments = (line as unknown as Array<{ text: string; itemIndex: number; font: unknown }>);
      for (let i = 0; i < lineFragments.length; i++) {
        const f = lineFragments[i];
        fragments.push({
          text: f.text,
          itemIndex: f.itemIndex,
          font: String(f.font),
          color: icons[f.itemIndex]?.color ?? "#a1a1aa",
        });
      }
      result.push(fragments);
    });

    return result;
  }, [icons, containerWidth]);

  if (lines.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5">
      {lines.map((line, li) => (
        <div key={li} className="flex w-full flex-wrap gap-1.5">
          {line.map((fragment, fi) => (
            <span
              key={`${li}-${fi}`}
              className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold"
              style={{
                background: fragment.color + "18",
                color: fragment.color,
              }}
            >
              {fragment.text}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
