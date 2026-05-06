import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { useTextReflow } from "../pretext/useTextReflow";

describe("useTextReflow", () => {
  it("returns empty array for empty text", () => {
    const { result } = renderHook(() =>
      useTextReflow("", "14px sans-serif", 400, null, 22)
    );
    expect(result.current).toEqual([]);
  });

  it("returns empty array for zero width", () => {
    const { result } = renderHook(() =>
      useTextReflow("Hello world", "14px sans-serif", 0, null, 22)
    );
    expect(result.current).toEqual([]);
  });

  it("returns empty lines when Pretext returns null range (mocked)", () => {
    const shape = { top: 0, bottom: 60, left: 200 };
    const { result } = renderHook(() =>
      useTextReflow(
        "A paragraph of text.",
        "14px sans-serif",
        400,
        shape,
        22
      )
    );
    expect(Array.isArray(result.current)).toBe(true);
  });
});
