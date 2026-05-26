import { defineConfig, devices } from "@playwright/test";

/**
 * Strata E2E config — single chromium project, single happy-path test.
 *
 * The dev server (Vite on :5173) must be reachable. If you already have
 * `npm run dev` running, Playwright reuses it. Otherwise it spawns one.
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
    baseURL: "http://localhost:5173",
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
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
