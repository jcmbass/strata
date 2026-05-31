/// <reference types="vitest/globals" />
import "@testing-library/jest-dom";
import { vi } from "vitest";

vi.mock("@chenglou/pretext", () => ({
  prepare: vi.fn(() => ({ _prepared: true })),
  layout: vi.fn(() => ({ height: 40, lineCount: 2 })),
  prepareWithSegments: vi.fn(() => ({ _prepared: true })),
  layoutNextLine: vi.fn(() => null),
}));
