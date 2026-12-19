// Pure DOM-free animation controller for the quiet ASCII margin & header character field.
// Kept free of DOM globals so both the browser React wrapper (`AsciiAmbientCanvas.tsx`) and
// Node Vitest unit tests can drive it directly under strict TypeScript checks.

import type { ThemeMode } from "@fluxvita/saveslot-ui/chart-theme";

const GLYPHS = [" ", "·", "·", ":", "-", "~", "+", "/", "=", "×", "#"] as const;
const CELL_W = 16;
const CELL_H = 18;
const HOVER_RADIUS = 148;
const TOP_BAND_START = 46;
const TOP_BAND_END = 122;
const POINTER_IDLE_MS = 180;

interface LatticeCell {
  readonly x: number;
  readonly y: number;
  readonly col: number;
  readonly row: number;
  ox: number;
  oy: number;
  vx: number;
  vy: number;
}

export interface AsciiCanvasContext {
  font: string;
  textAlign: string;
  textBaseline: string;
  fillStyle: string;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
}

export interface AsciiCanvasTarget {
  width: number;
  height: number;
  getContext(kind: "2d"): AsciiCanvasContext | null;
}

export interface AsciiMediaQueryList {
  readonly matches: boolean;
  addEventListener?(type: "change", listener: (e: { readonly matches: boolean }) => void): void;
  removeEventListener?(type: "change", listener: (e: { readonly matches: boolean }) => void): void;
  addListener?(listener: (e: { readonly matches: boolean }) => void): void;
  removeListener?(listener: (e: { readonly matches: boolean }) => void): void;
}

export interface AsciiListenerOptions {
  readonly passive?: boolean;
}

export interface AsciiAmbientEnv {
  readonly getSize: () => { readonly width: number; readonly height: number; readonly dpr: number };
  readonly getScrollY: () => number;
  readonly getStageBounds: () => { readonly left: number; readonly right: number } | null;
  readonly isHidden: () => boolean;
  readonly now: () => number;
  readonly matchReducedMotion: () => AsciiMediaQueryList | null;
  readonly requestFrame: (cb: (nowMs: number) => void) => number;
  readonly cancelFrame: (id: number) => void;
  readonly addWindowListener: (
    type: string,
    listener: (e: unknown) => void,
    options?: AsciiListenerOptions,
  ) => void;
  readonly removeWindowListener: (type: string, listener: (e: unknown) => void) => void;
  readonly addDocumentListener: (
    type: string,
    listener: (e: unknown) => void,
    options?: AsciiListenerOptions,
  ) => void;
  readonly removeDocumentListener: (type: string, listener: (e: unknown) => void) => void;
  readonly observeStage: (cb: () => void) => () => void;
}

export interface AsciiAmbientController {
  readonly setTheme: (nextTheme: ThemeMode) => void;
  readonly destroy: () => void;
}

export function mountAsciiAmbient(
  canvas: AsciiCanvasTarget,
  initialTheme: ThemeMode,
  env: AsciiAmbientEnv,
): AsciiAmbientController {
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return { setTheme: () => {}, destroy: () => {} };
  }

  const mql = env.matchReducedMotion();
  let reducedMotion = mql?.matches === true;
  let currentTheme: ThemeMode = initialTheme;
  let width = 0;
  let height = 0;
  let colLeft = 0;
  let colRight = 0;
  let cells: LatticeCell[] = [];
  let phase = 0;
  let rafId = 0;
  let lastMoveMs = 0;
  let destroyed = false;

  const pointer = { x: -9999, y: -9999, vx: 0, vy: 0, active: false, energy: 0 };

  const stopLoop = () => {
    if (rafId !== 0) {
      env.cancelFrame(rafId);
      rafId = 0;
    }
  };

  const resetMotionState = () => {
    pointer.x = -9999;
    pointer.y = -9999;
    pointer.vx = 0;
    pointer.vy = 0;
    pointer.active = false;
    pointer.energy = 0;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (cell === undefined) continue;
      cell.ox = 0;
      cell.oy = 0;
      cell.vx = 0;
      cell.vy = 0;
    }
  };

  const measureStage = () => {
    const bounds = env.getStageBounds();
    if (bounds !== null) {
      colLeft = bounds.left;
      colRight = bounds.right;
    } else {
      colLeft = Math.max(0, (width - 1020) / 2);
      colRight = width - colLeft;
    }
  };

  const rebuildGrid = () => {
    const size = env.getSize();
    width = Math.max(1, size.width);
    height = Math.max(1, size.height);
    canvas.width = Math.round(width * size.dpr);
    canvas.height = Math.round(height * size.dpr);
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    measureStage();

    const cols = Math.ceil(width / CELL_W) + 1;
    const rows = Math.ceil(height / CELL_H) + 1;
    const next: LatticeCell[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        next.push({
          x: c * CELL_W + CELL_W * 0.5,
          y: r * CELL_H + CELL_H * 0.5,
          col: c,
          row: r,
          ox: 0,
          oy: 0,
          vx: 0,
          vy: 0,
        });
      }
    }
    cells = next;
  };

  /** Draws one frame and returns whether further animation frames are needed to finish settling. */
  const drawFrame = (nowMs: number, staticOnly: boolean): boolean => {
    if (!staticOnly) {
      if (pointer.active && nowMs - lastMoveMs > POINTER_IDLE_MS) {
        pointer.active = false;
      }
      if (pointer.active || pointer.energy > 0.02) {
        phase += 0.014;
      }
      pointer.vx *= 0.72;
      pointer.vy *= 0.72;
      pointer.energy *= pointer.active ? 0.94 : 0.82;
      if (pointer.energy < 0.015) pointer.energy = 0;
    }

    ctx.clearRect(0, 0, width, height);
    ctx.font = '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const isLight = currentTheme === "light";
    const scrollY = env.getScrollY();
    const rSq = HOVER_RADIUS * HOVER_RADIUS;
    let maxDisp = 0;
    let maxVel = 0;

    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (cell === undefined) continue;

      const inWings = cell.x < colLeft - 4 || cell.x > colRight + 4;
      const docY = cell.y + scrollY;
      const inTopBand = docY >= TOP_BAND_START && docY <= TOP_BAND_END;

      if (!inWings && !inTopBand) continue;

      let zoneAlpha = 1;
      if (!inWings && inTopBand) {
        const progress = (docY - TOP_BAND_START) / (TOP_BAND_END - TOP_BAND_START);
        zoneAlpha = Math.cos(progress * Math.PI * 0.5) * 0.78;
        if (zoneAlpha <= 0.03) continue;
      }

      const wave =
        Math.sin(cell.col * 0.22 + phase * 1.15 + Math.cos(cell.row * 0.19 - phase * 0.65)) * 0.5 +
        Math.cos(cell.row * 0.16 - phase * 0.8 + cell.col * 0.09) * 0.5;
      const norm = (wave + 1) * 0.5;

      let hoverStrength = 0;
      if (!staticOnly && (pointer.active || pointer.energy > 0.015)) {
        const dx = cell.x - pointer.x;
        const dy = cell.y - pointer.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < rSq && d2 > 0.1) {
          const d = Math.sqrt(d2);
          const force = 1 - d / HOVER_RADIUS;
          const ease = force * force * Math.max(pointer.energy, pointer.active ? 1 : 0);
          hoverStrength = ease;
          const inv = 1 / d;
          cell.vx += (dx * inv * 19 * ease + pointer.vx * 0.3 * ease) * 0.18;
          cell.vy += (dy * inv * 19 * ease + pointer.vy * 0.3 * ease) * 0.18;
        }
      }

      if (!staticOnly) {
        cell.vx += -cell.ox * 0.14;
        cell.vy += -cell.oy * 0.14;
        cell.vx *= 0.74;
        cell.vy *= 0.74;
        cell.ox += cell.vx;
        cell.oy += cell.vy;
        const disp = Math.abs(cell.ox) + Math.abs(cell.oy);
        const vel = Math.abs(cell.vx) + Math.abs(cell.vy);
        if (disp > maxDisp) maxDisp = disp;
        if (vel > maxVel) maxVel = vel;
      }

      const idx = Math.min(
        GLYPHS.length - 1,
        Math.max(0, Math.floor((norm * 0.6 + hoverStrength * 0.56) * GLYPHS.length)),
      );
      const ch = GLYPHS[idx] ?? " ";
      if (ch === " ") continue;

      const baseAlpha = (isLight ? 0.075 + norm * 0.11 : 0.085 + norm * 0.13) * zoneAlpha;
      if (hoverStrength > 0.06) {
        const a = Math.min(0.86, baseAlpha + hoverStrength * 0.72);
        ctx.fillStyle = isLight
          ? `rgba(138, 86, 7, ${a.toFixed(3)})`
          : `rgba(242, 179, 61, ${a.toFixed(3)})`;
      } else {
        ctx.fillStyle = isLight
          ? `rgba(42, 58, 86, ${baseAlpha.toFixed(3)})`
          : `rgba(180, 192, 212, ${baseAlpha.toFixed(3)})`;
      }

      ctx.fillText(ch, cell.x + cell.ox, cell.y + cell.oy);
    }

    if (staticOnly) return false;
    const needsMore = pointer.active || pointer.energy > 0.015 || maxDisp >= 0.06 || maxVel >= 0.06;
    if (!needsMore) {
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        if (cell === undefined) continue;
        cell.ox = 0;
        cell.oy = 0;
        cell.vx = 0;
        cell.vy = 0;
      }
    }
    return needsMore;
  };

  const tick = (nowMs: number) => {
    rafId = 0;
    if (destroyed || env.isHidden() || reducedMotion) return;
    const needsMore = drawFrame(nowMs, false);
    if (needsMore && !destroyed && !env.isHidden() && !reducedMotion) {
      rafId = env.requestFrame(tick);
    }
  };

  const ensureRunning = () => {
    if (destroyed || env.isHidden() || reducedMotion || rafId !== 0) return;
    rafId = env.requestFrame(tick);
  };

  const drawSingleResting = () => {
    if (destroyed || env.isHidden()) return;
    drawFrame(env.now(), true);
  };

  const onPointerMove = (raw: unknown) => {
    if (destroyed || reducedMotion || env.isHidden()) return;
    const e = raw as { readonly clientX?: number; readonly clientY?: number };
    if (typeof e.clientX !== "number" || typeof e.clientY !== "number") return;
    if (pointer.x > -9000) {
      pointer.vx = (e.clientX - pointer.x) * 0.45;
      pointer.vy = (e.clientY - pointer.y) * 0.45;
    }
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
    pointer.energy = 1;
    lastMoveMs = env.now();
    ensureRunning();
  };

  const clearPointer = () => {
    if (destroyed) return;
    const hadActivity = pointer.active || pointer.energy > 0 || rafId !== 0;
    pointer.x = -9999;
    pointer.y = -9999;
    pointer.vx = 0;
    pointer.vy = 0;
    pointer.active = false;
    pointer.energy = 0;
    if (!hadActivity) return;
    if (reducedMotion || env.isHidden()) {
      stopLoop();
      resetMotionState();
      drawSingleResting();
      return;
    }
    const needsMore = drawFrame(env.now(), false);
    if (needsMore) {
      ensureRunning();
    } else {
      stopLoop();
    }
  };

  const onMouseOut = (raw: unknown) => {
    const e = raw as { readonly relatedTarget?: unknown };
    if (e.relatedTarget === null || e.relatedTarget === undefined) {
      clearPointer();
    }
  };

  const onVisibilityChange = () => {
    if (destroyed) return;
    if (env.isHidden()) {
      stopLoop();
      return;
    }
    drawSingleResting();
  };

  const onMotionChange = (e: { readonly matches: boolean }) => {
    if (destroyed) return;
    reducedMotion = e.matches;
    if (reducedMotion) {
      stopLoop();
      resetMotionState();
    }
    drawSingleResting();
  };

  const onResize = () => {
    if (destroyed) return;
    rebuildGrid();
    if (rafId === 0) drawSingleResting();
  };

  const onScroll = () => {
    if (destroyed) return;
    if (rafId === 0) drawSingleResting();
  };

  const onStageResize = () => {
    if (destroyed) return;
    measureStage();
    if (rafId === 0) drawSingleResting();
  };

  rebuildGrid();
  drawSingleResting();

  env.addWindowListener("pointermove", onPointerMove, { passive: true });
  env.addWindowListener("pointerleave", clearPointer, { passive: true });
  env.addWindowListener("blur", clearPointer, { passive: true });
  env.addWindowListener("mouseout", onMouseOut, { passive: true });
  env.addWindowListener("resize", onResize, { passive: true });
  env.addWindowListener("scroll", onScroll, { passive: true });
  env.addDocumentListener("mouseleave", clearPointer, { passive: true });
  env.addDocumentListener("visibilitychange", onVisibilityChange, { passive: true });

  if (mql !== null) {
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onMotionChange);
    } else if (typeof mql.addListener === "function") {
      mql.addListener(onMotionChange);
    }
  }

  const unobserveStage = env.observeStage(onStageResize);

  return {
    setTheme(nextTheme: ThemeMode) {
      if (destroyed || nextTheme === currentTheme) return;
      currentTheme = nextTheme;
      if (rafId === 0) {
        drawSingleResting();
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopLoop();
      env.removeWindowListener("pointermove", onPointerMove);
      env.removeWindowListener("pointerleave", clearPointer);
      env.removeWindowListener("blur", clearPointer);
      env.removeWindowListener("mouseout", onMouseOut);
      env.removeWindowListener("resize", onResize);
      env.removeWindowListener("scroll", onScroll);
      env.removeDocumentListener("mouseleave", clearPointer);
      env.removeDocumentListener("visibilitychange", onVisibilityChange);
      if (mql !== null) {
        if (typeof mql.removeEventListener === "function") {
          mql.removeEventListener("change", onMotionChange);
        } else if (typeof mql.removeListener === "function") {
          mql.removeListener(onMotionChange);
        }
      }
      unobserveStage();
    },
  };
}
