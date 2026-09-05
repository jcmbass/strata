import { test, expect } from "@playwright/test";
import { mockAgentResponse, EXPECTED_STAGE_COUNT } from "./mock-agent-stream";

/**
 * Happy-path smoke test:
 *
 *   user clicks hint → agent (mocked) creates 5-stage pipeline with 4 connections
 *   → user clicks "Run pipeline" → every stage reaches "Status: success".
 *
 * This is the full loop: chat input → POST /api/agent/chat → SSE parse →
 * canvas dispatch → pipeline runner orchestration → simulated logs →
 * runState transition. If this passes, the demo works.
 */
test("agent creates pipeline and run-all turns every stage green", async ({ page }) => {
  // Intercept the proxy request at the browser layer — no real network call.
  await page.route("**/api/agent/chat", async (route) => {
    await route.fulfill({
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
      },
      body: mockAgentResponse(),
    });
  });

  await page.goto("/");

  // Empty state renders the animated face and the hint buttons
  await expect(page.getByText("Strata Agent")).toBeVisible();
  const face = page.getByRole("img", { name: /Strata Agent/ });
  await expect(face).toBeVisible();
  const firstHint = page.getByRole("button", { name: /CI\/CD pipeline for Node\.js/i });
  await expect(firstHint).toBeVisible();

  await firstHint.click();

  // Regression guard: the face used to unmount with the empty state on the
  // first message. It must stay visible once the conversation has started.
  await expect(page.getByText("CI/CD pipeline for Node.js")).toBeVisible();
  await expect(face).toBeVisible();

  // Every card is a labelled region with "pipeline stage" in its aria-label.
  // Cards render as <section> (implicit region role) — matching by role/name
  // instead of the [role="region"] attribute selector, which stopped matching
  // when the explicit role attribute was dropped (commit 2a1fa75).
  const stages = page.getByRole("region", { name: /pipeline stage/ });
  await expect(stages).toHaveCount(EXPECTED_STAGE_COUNT, { timeout: 8_000 });

  // The pipeline controls overlay shows the stage/link count once cards exist.
  await expect(page.getByText(/5 stages · 4 links/)).toBeVisible();

  // Kick the whole pipeline.
  const runBtn = page.getByRole("button", { name: /^Run pipeline$/ });
  await expect(runBtn).toBeEnabled();
  await runBtn.click();

  // The run button keeps aria-label "Run pipeline" but its text content
  // flips to "Running…" while the orchestrator iterates. Disambiguate from
  // the card footers (which also show "running…") by targeting the button.
  await expect(runBtn.filter({ hasText: "Running…" })).toBeVisible({ timeout: 2_000 });

  // While the canvas runs, the face watches the pipeline — and stays put.
  await expect(face).toHaveAttribute("data-mood", "excited");

  // Every stage's aria-label flips to "Status: success" once its simulated
  // run completes. Slowest tech in this pipeline (kubernetes) caps around
  // ~2.6s and runs after 4 previous waves, so allow generous time.
  // Same role-based matching as the stage count above (see note there).
  const successCards = page.getByRole("region", { name: /Status: success/ });
  await expect(successCards).toHaveCount(EXPECTED_STAGE_COUNT, { timeout: 25_000 });

  // And no stages are stuck in failed.
  const failedCards = page.getByRole("region", { name: /Status: failed/ });
  await expect(failedCards).toHaveCount(0);
});
