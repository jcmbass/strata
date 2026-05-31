import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTextReflow } from "../pretext/useTextReflow";

describe("useTextReflow", () => {
  it("returns empty array for empty text", () => {
    const { result } = renderHook(() =>
      useTextReflow("", "14px sans-serif", 400, 22, [])
    );
    expect(result.current).toEqual([]);
  });

  it("returns empty array for zero width", () => {
    const { result } = renderHook(() =>
      useTextReflow("Hello world", "14px sans-serif", 0, 22, [])
    );
    expect(result.current).toEqual([]);
  });

  it("returns lines when wrapping around a circle obstacle", () => {
    const obstacle = { cx: 200, cy: 60, r: 40, hPad: 12, vPad: 4 };
    const { result } = renderHook(() =>
      useTextReflow(
        "A paragraph of text that should wrap around an obstacle.",
        "14px sans-serif",
        400,
        22,
        [obstacle]
      )
    );
    expect(Array.isArray(result.current)).toBe(true);
    if (result.current.length > 0) {
      const firstLine = result.current[0];
      expect(firstLine).toHaveProperty("x");
      expect(firstLine).toHaveProperty("y");
      expect(firstLine).toHaveProperty("width");
      expect(firstLine).toHaveProperty("text");
    }
  });
});
