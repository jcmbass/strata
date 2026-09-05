import { defineConfig } from "vitest/config";

// Extracted from vite.config.ts's `test` block during the Next.js migration
// (docs/nextjs-migration/plan.md §3.4). The suite is bundler-agnostic:
// esbuild transforms JSX/TSX, jsdom provides the DOM, and src/tests/setup.ts
// mocks @chenglou/pretext so no real text measurement happens in tests.
export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./src/tests/setup.ts"],
    globals: true,
    css: false,
    include: ["src/tests/**/*.test.{ts,tsx}"],
  },
});