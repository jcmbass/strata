import { describe, it, expect, vi } from "vitest";
import { reflowLogLines } from "../pretext/useLogReflow";
import * as pretext from "@chenglou/pretext";

describe("reflowLogLines", () => {
  it("returns empty result for zero-width container", () => {
    const { rows, totalHeight } = reflowLogLines(
      [{ text: "hello", kind: "info" as const }],
      "11px monospace",
      0,
      16
    );
    expect(rows).toEqual([]);
    expect(totalHeight).toBe(0);
  });

  it("returns empty result when no source lines are given", () => {
    const { rows, totalHeight } = reflowLogLines([], "11px monospace", 200, 16);
    expect(rows).toEqual([]);
    expect(totalHeight).toBe(0);
  });

  it("advances y by lineHeight for an empty source line", () => {
    const { rows, totalHeight } = reflowLogLines(
      [{ text: "", kind: "info" as const }],
      "11px monospace",
      200,
      16
    );
    expect(rows).toHaveLength(0);
    expect(totalHeight).toBe(16);
  });

  it("applies firstRowIndents to the first physical row of the indexed source line", () => {
    // Force layoutNextLine to emit exactly one row then null, twice — covers
    // both the cmd line (indented) and a body line (no indent).
    const callsByPrepared = new Map<unknown, number>();
    vi.mocked(pretext.layoutNextLine).mockImplementation((prepared, _cursor, _w) => {
      const calls = (callsByPrepared.get(prepared) ?? 0) + 1;
      callsByPrepared.set(prepared, calls);
      if (calls > 1) return null;
      return {
        text: "mock-line",
        width: 80,
        end: { segmentIndex: 0, graphemeIndex: 5 },
      } as unknown as ReturnType<typeof pretext.layoutNextLine>;
    });

    const { rows } = reflowLogLines(
      [
        { text: "vite build", kind: "cmd" as const },
        { text: "Done in 1.2s", kind: "success" as const },
      ],
      "11px monospace",
      200,
      16,
      { firstRowIndents: [14] }
    );

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ sourceIndex: 0, x: 14, y: 0, isFirstRow: true, kind: "cmd" });
    expect(rows[1]).toMatchObject({ sourceIndex: 1, x: 0, y: 16, isFirstRow: true, kind: "success" });

    vi.mocked(pretext.layoutNextLine).mockReturnValue(null);
  });
});
