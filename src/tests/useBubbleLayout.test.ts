import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { useBubbleLayout } from "../pretext/useBubbleLayout";

describe("useBubbleLayout", () => {
  it("returns minimum height for empty text", () => {
    const { result } = renderHook(() =>
      useBubbleLayout("", "16px Inter", 320, 20)
    );
    expect(result.current.height).toBe(20);
    expect(result.current.lineCount).toBe(1);
  });

  it("returns layout for valid text (mocked Pretext)", () => {
    const { result } = renderHook(() =>
      useBubbleLayout("Hello world", "16px Inter", 400, 20)
    );
    expect(result.current.height).toBeGreaterThanOrEqual(20);
    expect(result.current.lineCount).toBeGreaterThanOrEqual(1);
  });

  it("handles zero width gracefully", () => {
    const { result } = renderHook(() =>
      useBubbleLayout("Hello world", "16px Inter", 0, 20)
    );
    expect(result.current.height).toBe(20);
    expect(result.current.lineCount).toBe(1);
  });
});
