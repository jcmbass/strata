import type { TechKey } from "../../types";

export type LogKind = "cmd" | "info" | "dim" | "success" | "warn" | "error";

export interface LogLine {
  text: string;
  kind: LogKind;
  /** Milliseconds to wait before showing this line (from previous line). */
  delayMs: number;
}

interface Template {
  cmd: string;
  body: Array<Omit<LogLine, "text"> & { text: string }>;
  durationRange: [number, number];
}

const TEMPLATES: Record<TechKey, Template> = {
  github: {
    cmd: "git checkout main && git pull --rebase",
    body: [
      { text: "Reset branch to remote tracking", kind: "dim", delayMs: 80 },
      { text: "Receiving objects: 100% (47/47), 12.4 KiB", kind: "info", delayMs: 220 },
      { text: "Fast-forward: 6 files changed, 84 insertions(+)", kind: "info", delayMs: 180 },
      { text: "HEAD now at a3b2c41 chore: bump deps", kind: "success", delayMs: 140 },
    ],
    durationRange: [900, 1400],
  },
  npm: {
    cmd: "pnpm install --frozen-lockfile",
    body: [
      { text: "Lockfile is up to date, resolution skipped", kind: "dim", delayMs: 200 },
      { text: "Progress: resolved 247, reused 247, downloaded 0", kind: "info", delayMs: 280 },
      { text: "Done in 1.2s using pnpm v9.4.0", kind: "success", delayMs: 180 },
    ],
    durationRange: [1100, 1800],
  },
  vite: {
    cmd: "vite build",
    body: [
      { text: "vite v8.0.1 building for production…", kind: "dim", delayMs: 180 },
      { text: "transforming…", kind: "info", delayMs: 240 },
      { text: "✓ 247 modules transformed", kind: "info", delayMs: 300 },
      { text: "dist/assets/index-a3b2c.js   142.7 kB │ gzip: 47.3 kB", kind: "info", delayMs: 120 },
      { text: "dist/assets/index-d4e5f.css   18.4 kB │ gzip:  4.1 kB", kind: "info", delayMs: 80 },
      { text: "✓ built in 1.42s", kind: "success", delayMs: 160 },
    ],
    durationRange: [1400, 2100],
  },
  webpack: {
    cmd: "webpack --mode production",
    body: [
      { text: "compiled with 0 errors, 0 warnings", kind: "info", delayMs: 320 },
      { text: "asset main.js 168 KiB [emitted] [minimized]", kind: "info", delayMs: 140 },
      { text: "asset styles.css 22 KiB [emitted]", kind: "info", delayMs: 100 },
      { text: "✓ webpack 5.94.0 compiled successfully in 2.1s", kind: "success", delayMs: 200 },
    ],
    durationRange: [1800, 2400],
  },
  vitest: {
    cmd: "vitest run",
    body: [
      { text: "RUN  v3.0.5 /workspace", kind: "dim", delayMs: 160 },
      { text: "✓ src/utils/parse.test.ts  (12)", kind: "success", delayMs: 220 },
      { text: "✓ src/components/Card.test.tsx  (8)", kind: "success", delayMs: 180 },
      { text: "✓ src/agent/harness.test.ts  (26)", kind: "success", delayMs: 200 },
      { text: "Test Files  3 passed (3)  ·  Tests  46 passed (46)", kind: "success", delayMs: 160 },
    ],
    durationRange: [1400, 1900],
  },
  eslint: {
    cmd: "eslint src --ext .ts,.tsx",
    body: [
      { text: "Linting 138 files…", kind: "dim", delayMs: 200 },
      { text: "✓ no problems found", kind: "success", delayMs: 380 },
    ],
    durationRange: [700, 1100],
  },
  docker: {
    cmd: "docker build -t app:latest . && docker push",
    body: [
      { text: "[+] Building image layers…", kind: "dim", delayMs: 200 },
      { text: " => [internal] load build definition  0.0s", kind: "info", delayMs: 140 },
      { text: " => [1/4] FROM node:20-alpine        0.0s", kind: "info", delayMs: 160 },
      { text: " => [2/4] COPY package.json .        0.2s", kind: "info", delayMs: 160 },
      { text: " => [3/4] RUN pnpm i --prod          1.4s", kind: "info", delayMs: 240 },
      { text: " => exporting to image               0.3s", kind: "info", delayMs: 140 },
      { text: "✓ pushed app:latest (sha256:a3b2…)", kind: "success", delayMs: 200 },
    ],
    durationRange: [2200, 2900],
  },
  kubernetes: {
    cmd: "kubectl apply -f deployment.yaml",
    body: [
      { text: "deployment.apps/app configured", kind: "info", delayMs: 220 },
      { text: "service/app unchanged", kind: "dim", delayMs: 140 },
      { text: "Waiting for rollout to finish…", kind: "dim", delayMs: 320 },
      { text: "2 of 3 updated replicas are available…", kind: "info", delayMs: 300 },
      { text: "✓ deployment rolled out successfully", kind: "success", delayMs: 280 },
    ],
    durationRange: [1800, 2600],
  },
  prometheus: {
    cmd: "promtool check rules alerts.yml",
    body: [
      { text: "Checking 14 rule files…", kind: "dim", delayMs: 220 },
      { text: "SUCCESS: 47 rules found", kind: "info", delayMs: 240 },
      { text: "✓ all alerting rules valid", kind: "success", delayMs: 200 },
    ],
    durationRange: [800, 1200],
  },
  terminal: {
    cmd: "$ run-step",
    body: [
      { text: "Executing step…", kind: "dim", delayMs: 220 },
      { text: "✓ completed", kind: "success", delayMs: 320 },
    ],
    durationRange: [700, 1100],
  },
};

export function getTemplate(tech: TechKey): Template {
  return TEMPLATES[tech] ?? TEMPLATES.terminal;
}

/** Build the full ordered log lines for a tech (cmd line first, then body). */
export function buildLogLines(tech: TechKey): LogLine[] {
  const t = getTemplate(tech);
  return [{ text: t.cmd, kind: "cmd", delayMs: 60 }, ...t.body];
}

/** Pick a duration within the tech's natural range (deterministic-ish by id seed). */
export function pickDuration(tech: TechKey, seed: string): number {
  const [lo, hi] = getTemplate(tech).durationRange;
  // Cheap deterministic hash so the same card always shows the same duration.
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  const t = Math.abs(h) / 0x7fffffff;
  return Math.round(lo + (hi - lo) * t);
}
