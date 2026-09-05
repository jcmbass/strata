import { defineConfig, devices } from "@playwright/test";

/**
 * Strata E2E config — single chromium project, single happy-path test.
 *
 * The dev server (Next.js on :3000) must be reachable. If you already have
 * `pnpm dev:next` running, Playwright reuses it. Otherwise it spawns one.
 * Next + client-side mount is slower than Vite, hence the 120s webServer
 * timeout. Note: the `loading` fallback in app/page.tsx renders an empty
 * canvas-colored div — the specs wait on real app elements (e.g. the
 * "Strata Agent" heading), never on that fallback.
 *
 * The xAI proxy (uvicorn on :8000) is NOT required: tests intercept
 * /api/agent/chat at the browser layer with `page.route`, so no real
 * agent call is ever made (no API key, no credits burned).
 */
export default defineConfig({
  testDir: "./e2e",
  // *.e2e.ts (not *.spec.ts) keeps these files out of vitest's default glob.
  testMatch: /.*\.e2e\.ts/,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "github" : "list",
  timeout: 30_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    video: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "pnpm dev:next",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});