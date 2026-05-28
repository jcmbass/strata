import { useEffect, useRef } from "react";
import { prepareWithSegments } from "@chenglou/pretext";

// ---------------------------------------------------------------------------
// Small Pretext-driven ASCII face used as the Strata Agent "logo".
// The brightness-field + variable-typography pipeline is the same trick from
// pretext/pages/demos/variable-typographic-ascii.ts — we just paint a face
// (two eyes + a mouth) into the field instead of a particle simulation.
//   - mood="smile":    open eyes + smile arc + soft breath, periodic blink
//   - mood="thinking": eyes glance up, mouth becomes an "o", three dots
//                       float above the head pulsing in sequence
// Pretext picks the glyph per cell from a palette built with
// prepareWithSegments() so character weights/widths reflect brightness.
// ---------------------------------------------------------------------------

const COLS = 22;
const ROWS = 6;
const FONT_SIZE = 11;
const LINE_HEIGHT = 12;
const TARGET_ROW_W = 132;
const PROP_FAMILY = 'Georgia, Palatino, "Times New Roman", serif';

const FIELD_OVERSAMPLE = 2;
const FIELD_COLS = COLS * FIELD_OVERSAMPLE;
const FIELD_ROWS = ROWS * FIELD_OVERSAMPLE;
const CANVAS_W = 132;
const CANVAS_H = Math.round(CANVAS_W * ((ROWS * LINE_HEIGHT) / TARGET_ROW_W));
const FIELD_SCALE_X = FIELD_COLS / CANVAS_W;
const FIELD_SCALE_Y = FIELD_ROWS / CANVAS_H;

const CHARSET = ".,:;!+-=*#@%&abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const WEIGHTS = [300, 500, 800] as const;
const STYLES = ["normal", "italic"] as const;

type FontStyleVariant = (typeof STYLES)[number];
type PaletteEntry = {
  char: string;
  weight: number;
  style: FontStyleVariant;
  width: number;
  brightness: number;
};
type BrightnessEntry = { html: string };

// ---------------------------------------------------------------------------
// Palette construction — runs once, lazily, on first render.
// Uses Pretext's prepareWithSegments() to measure each character's true
// rendered width in the chosen proportional font, so we can pick the glyph
// whose typographic weight best matches a target cell width.
// ---------------------------------------------------------------------------
let cachedLookup: BrightnessEntry[] | null = null;

function buildPalette(): BrightnessEntry[] {
  if (cachedLookup) return cachedLookup;
  if (typeof document === "undefined") return [];

  const probe = document.createElement("canvas");
  probe.width = 28;
  probe.height = 28;
  const probeCtx = probe.getContext("2d", { willReadFrequently: true });
  if (!probeCtx) return [];

  const palette: PaletteEntry[] = [];
  for (const style of STYLES) {
    for (const weight of WEIGHTS) {
      const font = `${style === "italic" ? "italic " : ""}${weight} ${FONT_SIZE}px ${PROP_FAMILY}`;
      for (const ch of CHARSET) {
        const prepared = prepareWithSegments(ch, font);
        const width = prepared.widths.length > 0 ? prepared.widths[0]! : 0;
        if (width <= 0) continue;

        probeCtx.clearRect(0, 0, 28, 28);
        probeCtx.font = font;
        probeCtx.fillStyle = "#fff";
        probeCtx.textBaseline = "middle";
        probeCtx.fillText(ch, 1, 14);
        const data = probeCtx.getImageData(0, 0, 28, 28).data;
        let sum = 0;
        for (let i = 3; i < data.length; i += 4) sum += data[i]!;
        const brightness = sum / (255 * 28 * 28);

        palette.push({ char: ch, weight, style, width, brightness });
      }
    }
  }

  const maxB = Math.max(...palette.map((p) => p.brightness));
  if (maxB > 0) for (const p of palette) p.brightness /= maxB;
  palette.sort((a, b) => a.brightness - b.brightness);

  const targetCellW = TARGET_ROW_W / COLS;
  const lookup: BrightnessEntry[] = [];
  for (let byte = 0; byte < 256; byte++) {
    const target = byte / 255;
    if (target < 0.04) {
      lookup.push({ html: " " });
      continue;
    }
    let lo = 0;
    let hi = palette.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (palette[mid]!.brightness < target) lo = mid + 1;
      else hi = mid;
    }
    let best = palette[lo]!;
    let bestScore = Infinity;
    const start = Math.max(0, lo - 12);
    const end = Math.min(palette.length, lo + 12);
    for (let i = start; i < end; i++) {
      const e = palette[i]!;
      const bErr = Math.abs(e.brightness - target) * 2.5;
      const wErr = Math.abs(e.width - targetCellW) / targetCellW;
      const score = bErr + wErr;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    const alpha = Math.max(2, Math.min(10, Math.round(target * 10)));
    lookup.push({
      html: `<span class="af-w${best.weight} ${best.style === "italic" ? "af-it " : ""}af-a${alpha}">${escChar(best.char)}</span>`,
    });
  }
  cachedLookup = lookup;
  return lookup;
}

function escChar(ch: string): string {
  if (ch === "<") return "&lt;";
  if (ch === ">") return "&gt;";
  if (ch === "&") return "&amp;";
  if (ch === '"') return "&quot;";
  return ch;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export type AsciiFlowMood = "smile" | "thinking";

export function AsciiFlow({
  size = 132,
  mood = "smile",
}: {
  size?: number;
  mood?: AsciiFlowMood;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<HTMLDivElement[]>([]);
  // Mood is read from a ref inside the RAF loop so we don't tear down/restart
  // the animation when the parent changes status.
  const moodRef = useRef(mood);
  moodRef.current = mood;

  useEffect(() => {
    const lookup = buildPalette();
    if (lookup.length === 0) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const field = new Float32Array(FIELD_COLS * FIELD_ROWS);

    // Precomputed splat kernels with separate x/y radii so we can build
    // squashed shapes (e.g. flat "closed eye" lids).
    const makeStamp = (rxPx: number, ryPx: number) => {
      const frx = Math.max(0.5, rxPx * FIELD_SCALE_X);
      const fry = Math.max(0.5, ryPx * FIELD_SCALE_Y);
      const rx = Math.max(1, Math.ceil(frx));
      const ry = Math.max(1, Math.ceil(fry));
      const sx = rx * 2 + 1;
      const v = new Float32Array(sx * (ry * 2 + 1));
      for (let y = -ry; y <= ry; y++) {
        for (let x = -rx; x <= rx; x++) {
          const d = Math.sqrt((x / frx) ** 2 + (y / fry) ** 2);
          let a = 0;
          if (d < 1) a = d < 0.35 ? 0.5 + (0.18 - 0.5) * (d / 0.35) : 0.18 * (1 - (d - 0.35) / 0.65);
          v[(y + ry) * sx + x + rx] = a;
        }
      }
      return { rx, ry, sx, v };
    };

    const eyeOpen = makeStamp(5, 5);
    const eyeBlink = makeStamp(6, 0.6); // wide and short — "closed lid"
    const mouthDot = makeStamp(3, 2.5);
    const thoughtDot = makeStamp(2.5, 2);

    const splat = (
      cx: number,
      cy: number,
      st: ReturnType<typeof makeStamp>,
      mult = 1,
    ) => {
      const gx = Math.round(cx * FIELD_SCALE_X);
      const gy = Math.round(cy * FIELD_SCALE_Y);
      for (let y = -st.ry; y <= st.ry; y++) {
        const fy = gy + y;
        if (fy < 0 || fy >= FIELD_ROWS) continue;
        const fr = fy * FIELD_COLS;
        const sr = (y + st.ry) * st.sx;
        for (let x = -st.rx; x <= st.rx; x++) {
          const fx = gx + x;
          if (fx < 0 || fx >= FIELD_COLS) continue;
          const sv = st.v[sr + x + st.rx]! * mult;
          if (sv <= 0) continue;
          field[fr + fx] = Math.min(1, field[fr + fx]! + sv);
        }
      }
    };

    let raf = 0;
    let running = true;
    const t0 = performance.now();

    const paintFrame = (t: number) => {
      field.fill(0);

      // Continuous gentle motion so the face never sits perfectly still —
      // satisfies the "siempre animado" requirement even between blinks.
      const breath = Math.sin(t * 0.0018) * 0.7;
      const sway = Math.sin(t * 0.0009) * 0.5;

      // Blink cycle: ~150ms closed every ~4.5s, mood-independent.
      const blinkCycle = 4500;
      const blinkPhase = (t % blinkCycle) / blinkCycle;
      const blinking = blinkPhase < 0.035;

      const leftEyeX = CANVAS_W * 0.32 + sway;
      const rightEyeX = CANVAS_W * 0.68 + sway;
      const eyeYBase = CANVAS_H * 0.34 + breath;

      const isThinking = moodRef.current === "thinking";

      if (isThinking) {
        // Eyes glance up + slowly drift side to side ("considering").
        const drift = Math.sin(t * 0.0011) * 2;
        const eyeY = eyeYBase - 3;
        if (blinking) {
          splat(leftEyeX + drift, eyeY, eyeBlink);
          splat(rightEyeX + drift, eyeY, eyeBlink);
        } else {
          splat(leftEyeX + drift, eyeY, eyeOpen);
          splat(rightEyeX + drift, eyeY, eyeOpen);
        }

        // Small open "o" mouth, slightly off-center to feel pensive.
        const mouthX = CANVAS_W * 0.5 + Math.sin(t * 0.0007) * 1.2;
        const mouthY = CANVAS_H * 0.72 + breath;
        splat(mouthX, mouthY, mouthDot);

        // Three thought dots in a rising line, alpha-pulsing in sequence.
        for (let i = 0; i < 3; i++) {
          const phase = ((t * 0.0011 + i * 0.33) % 1);
          const alpha = Math.max(0, Math.sin(phase * Math.PI));
          if (alpha <= 0.1) continue;
          const dx = CANVAS_W * (0.74 + i * 0.07);
          const dy = CANVAS_H * (0.22 - i * 0.06) + breath * 0.5;
          splat(dx, dy, thoughtDot, alpha);
        }
      } else {
        // Smile: open eyes + downward-curving arc for the mouth.
        const eyeY = eyeYBase;
        if (blinking) {
          splat(leftEyeX, eyeY, eyeBlink);
          splat(rightEyeX, eyeY, eyeBlink);
        } else {
          splat(leftEyeX, eyeY, eyeOpen);
          splat(rightEyeX, eyeY, eyeOpen);
        }

        // Smile arc: 7 dots along y = cy + (1 - t²) * depth.
        const mouthCx = CANVAS_W * 0.5 + sway;
        const mouthCy = CANVAS_H * 0.62 + breath;
        const N = 7;
        const spread = 18;
        const depth = 6;
        for (let i = 0; i < N; i++) {
          const ti = (i / (N - 1)) * 2 - 1;
          const x = mouthCx + ti * spread;
          const y = mouthCy + (1 - ti * ti) * depth;
          splat(x, y, mouthDot);
        }
      }

      // Downsample brightness field → 22×6 grid → glyph row HTML.
      for (let row = 0; row < ROWS; row++) {
        let html = "";
        const fr = row * FIELD_OVERSAMPLE * FIELD_COLS;
        for (let col = 0; col < COLS; col++) {
          const fc = col * FIELD_OVERSAMPLE;
          let b = 0;
          for (let sy = 0; sy < FIELD_OVERSAMPLE; sy++) {
            const ro = fr + sy * FIELD_COLS + fc;
            for (let sx = 0; sx < FIELD_OVERSAMPLE; sx++) b += field[ro + sx]!;
          }
          const byte = Math.min(
            255,
            ((b / (FIELD_OVERSAMPLE * FIELD_OVERSAMPLE)) * 255) | 0,
          );
          html += lookup[byte]!.html;
        }
        const node = rowRefs.current[row];
        if (node) node.innerHTML = html;
      }
    };

    const tick = (now: number) => {
      paintFrame(now - t0);
      if (running && !reducedMotion) raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div
      ref={boxRef}
      className="af-box"
      style={{ width: size, height: Math.round((size * (ROWS * LINE_HEIGHT)) / TARGET_ROW_W) + 8 }}
      // A grid of weighted-glyph divs rendering an animated face — this is an
      // image conveyed through text, so role="img" + aria-label is correct.
      // There's no semantic HTML element for generated ASCII art.
      // oxlint-disable-next-line react-doctor/prefer-tag-over-role
      role="img"
      aria-label={
        mood === "thinking"
          ? "Strata Agent — thinking face"
          : "Strata Agent — smiling face"
      }
    >
      {Array.from({ length: ROWS }).map((_, i) => (
        <div
          key={i}
          ref={(el) => {
            if (el) rowRefs.current[i] = el;
          }}
          className="af-row"
          style={{ height: LINE_HEIGHT, lineHeight: `${LINE_HEIGHT}px` }}
        />
      ))}
    </div>
  );
}
