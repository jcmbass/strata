import { useEffect, useRef } from "react";
import { prepareWithSegments } from "@chenglou/pretext";

// ---------------------------------------------------------------------------
// Dense Pretext-driven ASCII face used as the Strata Agent "logo".
// The brightness-field + variable-typography pipeline is the same trick from
// pretext/pages/demos/variable-typographic-ascii.ts — we paint a face (brows,
// eyes, mouth, cheeks) into the field instead of a particle simulation.
//
// This restores the 2026-05-31 deployment version (42×26 grid, 9px rows,
// fixed 214×246 box). Deltas vs. the sparse interim version:
//   - the palette returns {cells, filler}: empty runs are packed into
//     invisible (opacity 0) spans of the width-matched "filler" glyph, so
//     every row is a full 42 cells wide in a proportional font
//   - 5 moods (smile / thinking / happy / concerned / excited) driven by a
//     parameter table with per-frame smoothing (lerp @ 0.12)
//   - the face is drawn from parts: brow arcs (5 dots), soft eye socket +
//     pupil, squint arc, closed-lid line, cheek highlights, an 11-dot mouth
//     arc with an optional open-mouth splat
//   - the loop runs throttled to ~30fps (1000/30ms) with continuous drift:
//     breath, sway, eye darts, and a 150ms blink dip every 3.8s
//   - glyph opacity is inlined (0.1 → 1.0 linear ramp) so the face doesn't
//     depend on the .af-aN CSS rules that the interim stylesheet dropped
// Pretext picks the glyph per cell from a palette built with
// prepareWithSegments() so character weights/widths reflect brightness.
// ---------------------------------------------------------------------------

const COLS = 42;
const ROWS = 26;
const FONT_SIZE = 9;
const LINE_HEIGHT = 9;
const CANVAS_W = 200;
const CANVAS_H = ROWS * LINE_HEIGHT;
const PROP_FAMILY = 'Georgia, Palatino, "Times New Roman", serif';

const FIELD_OVERSAMPLE = 2;
const FIELD_COLS = COLS * FIELD_OVERSAMPLE;
const FIELD_ROWS = ROWS * FIELD_OVERSAMPLE;
const FIELD_SCALE_X = FIELD_COLS / CANVAS_W;
const FIELD_SCALE_Y = FIELD_ROWS / CANVAS_H;
// Target rendered width of a single glyph cell (drives palette selection).
const TARGET_CELL_W = CANVAS_W / COLS;

// Fixed box geometry from the original deployment: canvas + padding + border.
const BOX_W = CANVAS_W + 14; // 214
const BOX_H = CANVAS_H + 12; // 246

const CHARSET = ".,:;!+-=*#@%&abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const WEIGHTS = [300, 500, 800] as const;
const STYLES = ["normal", "italic"] as const;
// The original painted at ~30fps instead of on every RAF tick.
const FRAME_MIN_MS = 1000 / 30;

type FontStyleVariant = (typeof STYLES)[number];
type PaletteEntry = {
  char: string;
  weight: number;
  style: FontStyleVariant;
  width: number;
  brightness: number;
};
type PaletteCell =
  | { empty: true }
  | { empty: false; cls: string; char: string; alpha: number };

// ---------------------------------------------------------------------------
// Mood parameter table — every face part is positioned from these numbers.
// browInner/browOuter tilt the brow line (negative = raised inner corner),
// eyeOpen selects the eye rendering (closed lid < 0.14, squint arc < 0.62,
// else open socket + pupil), lookX/lookY move the pupil, mouthCurve bends
// the mouth arc (negative = frown), mouthOpen splats an "o" on top, cheek
// lifts a highlight blob under the eyes.
// ---------------------------------------------------------------------------
type MoodParams = {
  browInner: number;
  browOuter: number;
  browY: number;
  eyeOpen: number;
  lookX: number;
  lookY: number;
  mouthCurve: number;
  mouthOpen: number;
  mouthY: number;
  mouthW: number;
  cheek: number;
};

const MOODS: Record<AsciiFlowMood, MoodParams> = {
  smile: {
    browInner: -1,
    browOuter: 0,
    browY: 0,
    eyeOpen: 1,
    lookX: 0,
    lookY: 0,
    mouthCurve: 6,
    mouthOpen: 0,
    mouthY: 0,
    mouthW: 40,
    cheek: 0,
  },
  thinking: {
    browInner: -5,
    browOuter: -1,
    browY: -2,
    eyeOpen: 0.9,
    lookX: 5,
    lookY: -5,
    mouthCurve: -1,
    mouthOpen: 5,
    mouthY: -2,
    mouthW: 18,
    cheek: 0,
  },
  happy: {
    browInner: -3,
    browOuter: -1,
    browY: -2,
    eyeOpen: 0.45,
    lookX: 0,
    lookY: 0,
    mouthCurve: 11,
    mouthOpen: 7,
    mouthY: 2,
    mouthW: 50,
    cheek: 0.7,
  },
  concerned: {
    browInner: -7,
    browOuter: 4,
    browY: -1,
    eyeOpen: 1.05,
    lookX: 0,
    lookY: 3,
    mouthCurve: -7,
    mouthOpen: 0,
    mouthY: 4,
    mouthW: 34,
    cheek: 0,
  },
  excited: {
    browInner: -4,
    browOuter: -3,
    browY: -2,
    eyeOpen: 1.15,
    lookX: 0,
    lookY: -1,
    mouthCurve: 8,
    mouthOpen: 4,
    mouthY: 0,
    mouthW: 38,
    cheek: 0.3,
  },
};

export type AsciiFlowMood = "smile" | "thinking" | "happy" | "concerned" | "excited";

// ---------------------------------------------------------------------------
// Palette construction — runs once, lazily, on first render.
// Uses Pretext's prepareWithSegments() to measure each character's true
// rendered width in the chosen proportional font, so we can pick the glyph
// whose typographic weight best matches a target cell width. Also picks the
// single "filler" glyph whose advance width best matches the cell — it is
// rendered invisible to pad empty cells so rows keep a uniform width.
// ---------------------------------------------------------------------------
let cachedPalette: { cells: PaletteCell[]; filler: string } | null = null;

function buildPalette(): { cells: PaletteCell[]; filler: string } {
  if (cachedPalette) return cachedPalette;
  if (typeof document === "undefined") return { cells: [], filler: " " };

  const probe = document.createElement("canvas");
  probe.width = 28;
  probe.height = 28;
  const probeCtx = probe.getContext("2d", { willReadFrequently: true });
  if (!probeCtx) return { cells: [], filler: " " };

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

  // Filler: the glyph whose advance width best matches one cell.
  let filler = palette[0]?.char ?? " ";
  let bestFillerW = Infinity;
  for (const e of palette) {
    const wErr = Math.abs(e.width - TARGET_CELL_W);
    if (wErr < bestFillerW) {
      bestFillerW = wErr;
      filler = e.char;
    }
  }

  const cells: PaletteCell[] = [];
  for (let byte = 0; byte < 256; byte++) {
    const target = byte / 255;
    if (target < 0.05) {
      cells.push({ empty: true });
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
      const score =
        Math.abs(e.brightness - target) * 2.5 +
        Math.abs(e.width - TARGET_CELL_W) / TARGET_CELL_W;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    const alpha = Math.max(1, Math.min(10, Math.round(target * 10)));
    cells.push({
      empty: false,
      cls: `af-w${best.weight}${best.style === "italic" ? " af-it" : ""}`,
      char: escChar(best.char),
      alpha,
    });
  }
  cachedPalette = { cells, filler };
  return cachedPalette;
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
export function AsciiFlow({
  mood = "smile",
}: {
  /** Accepted for caller compatibility; the restored geometry is fixed. */
  size?: number;
  mood?: AsciiFlowMood;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  // Mood is read from a ref inside the RAF loop so we don't tear down/restart
  // the animation when the parent changes status.
  const moodRef = useRef(mood);
  moodRef.current = mood;

  useEffect(() => {
    const { cells, filler } = buildPalette();
    if (cells.length === 0) return;
    const box = boxRef.current;
    if (!box) return;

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
          if (d < 1) a = d < 0.4 ? 1 : 1 - (d - 0.4) / 0.6;
          v[(y + ry) * sx + x + rx] = a;
        }
      }
      return { rx, ry, sx, v };
    };

    const eyeSocket = makeStamp(12, 15);
    const pupil = makeStamp(5, 6);
    const eyeClosed = makeStamp(12, 1.5); // wide and short — "closed lid"
    const browDot = makeStamp(2.4, 2);
    const mouthDot = makeStamp(2.6, 2.2);
    const mouthOpenStamp = makeStamp(7, 6);
    const thoughtDot = makeStamp(2.4, 2);
    const cheekStamp = makeStamp(10, 7);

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

    // Arc of `count` dots along y = cy + curve * (1 - t²), t ∈ [-1, 1].
    const splatArc = (
      cx: number,
      cy: number,
      halfSpread: number,
      curve: number,
      st: ReturnType<typeof makeStamp>,
      count: number,
      mult = 1,
    ) => {
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
        splat(cx + t * halfSpread, cy + curve * (1 - t * t), st, mult);
      }
    };

    // Face anchors (canvas-space, from the original deployment).
    const centerX = CANVAS_W * 0.5;
    const eyeY = CANVAS_H * 0.4;
    const browBaseY = eyeY - 26;
    const mouthBaseY = CANVAS_H * 0.74;
    const cheekY = eyeY + 42;
    const eyeDx = 35;

    // Brow: 5 dots from the inner corner to the outer corner.
    const drawBrow = (
      eyeCx: number,
      m: MoodParams,
      dx: number,
      dy: number,
    ) => {
      const inward = eyeCx < centerX ? 1 : -1;
      const innerX = eyeCx + inward * 14;
      const outerX = eyeCx - inward * 14;
      const innerY = browBaseY + m.browY + m.browInner;
      const outerY = browBaseY + m.browY + m.browOuter;
      for (let i = 0; i < 5; i++) {
        const t = i / 4;
        const x = innerX + (outerX - innerX) * t + dx;
        const y = innerY + (outerY - innerY) * t + dy;
        splat(x, y, browDot, 0.55);
      }
    };

    // Eye: closed lid line / squint arc / open socket + pupil by eyeOpen.
    const drawEye = (eyeCx: number, m: MoodParams, dx: number, dy: number) => {
      const open = m.eyeOpen;
      const x = eyeCx + dx;
      const y = eyeY + dy;
      if (open < 0.14) {
        splat(x, y, eyeClosed, 0.95);
      } else if (open < 0.62) {
        splatArc(x, y, 10, -5, mouthDot, 7, 0.9);
      } else {
        splat(x, y, eyeSocket, 0.3);
        const lookX = Math.max(-7, Math.min(7, m.lookX));
        const lookY = Math.max(-7, Math.min(7, m.lookY));
        splat(x + lookX, y + lookY, pupil, 1);
      }
    };

    let raf = 0;
    let running = true;
    let lastPaint = -Infinity;
    const t0 = performance.now();
    // Per-frame smoothed mood params (lerp toward the target mood table);
    // mutated field-by-field, never reassigned.
    const current: MoodParams = { ...MOODS[moodRef.current] };

    const paintFrame = (t: number) => {
      field.fill(0);

      // Smooth every mood parameter toward the current target (lerp 0.12).
      const target = MOODS[moodRef.current];
      for (const key of Object.keys(target) as (keyof MoodParams)[]) {
        current[key] += (target[key] - current[key]) * 0.12;
      }

      // Continuous gentle motion so the face never sits perfectly still.
      const breath = Math.sin(t * 0.0016) * 1.2;
      const sway = Math.sin(t * 0.0009) * 1.4;
      const dartX = Math.sin(t * 0.0007) * 3 + Math.sin(t * 0.0019) * 1.2;
      const dartY = Math.sin(t * 0.0005) * 1.6;

      // Blink: smooth 150ms dip of eyeOpen every 3.8s, mood-independent.
      const blinkPhase = t % 3800;
      const blink =
        blinkPhase < 150 ? 1 - Math.sin((blinkPhase / 150) * Math.PI) : 1;

      const m: MoodParams = {
        ...current,
        eyeOpen: current.eyeOpen * blink,
        lookX: current.lookX + dartX * 0.6,
        lookY: current.lookY + dartY * 0.6,
      };
      const isThinking = moodRef.current === "thinking";

      const leftEyeX = centerX - eyeDx;
      const rightEyeX = centerX + eyeDx;
      drawBrow(leftEyeX, m, sway, breath);
      drawBrow(rightEyeX, m, sway, breath);
      drawEye(leftEyeX, m, sway, breath);
      drawEye(rightEyeX, m, sway, breath);

      if (current.cheek > 0.05) {
        const cheekMult = current.cheek * 0.4;
        splat(leftEyeX + sway, cheekY + breath, cheekStamp, cheekMult);
        splat(rightEyeX + sway, cheekY + breath, cheekStamp, cheekMult);
      }

      // Mouth arc (11 dots) + optional open-mouth "o" splat.
      const mouthX = centerX + sway;
      const mouthY = mouthBaseY + current.mouthY + breath;
      splatArc(mouthX, mouthY, current.mouthW / 2, current.mouthCurve, mouthDot, 11, 0.95);
      if (current.mouthOpen > 0.6) {
        const openMult = Math.min(1, current.mouthOpen / 7);
        splat(mouthX, mouthY + current.mouthCurve * 0.4, mouthOpenStamp, 0.8 * openMult);
      }

      // Thinking mood: three thought dots pulsing in a rising line.
      if (isThinking) {
        for (let i = 0; i < 3; i++) {
          const phase = (t * 0.0011 + i * 0.33) % 1;
          const alpha = Math.max(0, Math.sin(phase * Math.PI));
          if (alpha <= 0.1) continue;
          const dx = CANVAS_W * (0.72 + i * 0.08);
          const dy = CANVAS_H * (0.2 - i * 0.05) + breath * 0.5;
          splat(dx, dy, thoughtDot, alpha);
        }
      }

      // Downsample the brightness field → 42×26 grid → row HTML. Empty runs
      // are packed into invisible filler spans so every row is exactly 42
      // cells wide even in a proportional font.
      let html = "";
      for (let row = 0; row < ROWS; row++) {
        // Inline row metrics (old .af-row CSS: 9px font / 9px line box) so the
        // restored geometry doesn't depend on the interim stylesheet's 11px.
        let rowHtml =
          '<div class="af-row" style="height:9px;line-height:9px;font-size:9px">';
        let run = 0;
        const rowOffset = row * FIELD_OVERSAMPLE * FIELD_COLS;
        for (let col = 0; col < COLS; col++) {
          const colOffset = col * FIELD_OVERSAMPLE;
          let b = 0;
          for (let sy = 0; sy < FIELD_OVERSAMPLE; sy++) {
            const ro = rowOffset + sy * FIELD_COLS + colOffset;
            for (let sx = 0; sx < FIELD_OVERSAMPLE; sx++) b += field[ro + sx]!;
          }
          const cell =
            cells[Math.min(255, ((b / (FIELD_OVERSAMPLE * FIELD_OVERSAMPLE)) * 255) | 0)]!;
          // Note: the project compiles with strict:false, which disables
          // truthiness narrowing on boolean-literal discriminants — so the
          // guard uses the `in` operator instead of `if (cell.empty)`.
          if (!("cls" in cell)) {
            run++;
            continue;
          }
          if (run > 0) {
            rowHtml += `<span class="af-e" style="opacity:0">${escChar(filler).repeat(run)}</span>`;
            run = 0;
          }
          // Opacity inlined on the old 0.1 → 1.0 linear ramp.
          rowHtml += `<span class="${cell.cls}" style="opacity:${(cell.alpha / 10).toFixed(1)}">${cell.char}</span>`;
        }
        if (run > 0) {
          rowHtml += `<span class="af-e" style="opacity:0">${escChar(filler).repeat(run)}</span>`;
        }
        rowHtml += "</div>";
        html += rowHtml;
      }
      box.innerHTML = html;
    };

    const tick = (now: number) => {
      if (now - lastPaint >= FRAME_MIN_MS) {
        lastPaint = now;
        paintFrame(now - t0);
      }
      if (running && !reducedMotion) raf = requestAnimationFrame(tick);
    };

    if (reducedMotion) {
      paintFrame(0);
    } else {
      raf = requestAnimationFrame(tick);
    }
    return () => {
      running = false;
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div
      ref={boxRef}
      className="af-box"
      style={{ width: BOX_W, height: BOX_H, maxWidth: "100%" }}
      // A grid of weighted-glyph divs rendering an animated face — this is an
      // image conveyed through text, so role="img" + aria-label is correct.
      // There's no semantic HTML element for generated ASCII art.
      // oxlint-disable-next-line react-doctor/prefer-tag-over-role
      role="img"
      aria-label={
        mood === "thinking"
          ? "Strata Agent — thinking face"
          : mood === "excited"
            ? "Strata Agent — watching the pipeline run"
            : mood === "happy"
              ? "Strata Agent — happy face"
              : mood === "concerned"
                ? "Strata Agent — concerned face"
                : "Strata Agent — smiling face"
      }
    />
  );
}