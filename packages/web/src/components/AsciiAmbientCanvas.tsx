// Subtle flowing ASCII character field in the outer margin wings + top ambient header band.
// Responds to pointer hover with smooth spring displacement and amber highlight.
// Strict CSP safe (bundled Canvas 2D only, zero inline styles/scripts), pauses when hidden,
// and honors `prefers-reduced-motion: reduce`.

import { useEffect, useRef } from "react";
import type { ThemeMode } from "../blocks/chart-theme.ts";

const GLYPHS = [" ", "·", "·", ":", "-", "~", "+", "/", "=", "×", "#"] as const;
const CELL_W = 16;
const CELL_H = 18;
const HOVER_RADIUS = 148;
const TOP_BAND_START = 46;
const TOP_BAND_END = 122;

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

export function AsciiAmbientCanvas({ theme }: { readonly theme: ThemeMode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;

    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let width = 0;
    let height = 0;
    let colLeft = 0;
    let colRight = 0;
    let cells: LatticeCell[] = [];
    let phase = 0;
    let rafId = 0;
    let lastDrawMs = 0;
    let settled = true;

    const pointer = { x: -9999, y: -9999, vx: 0, vy: 0, active: false, energy: 0 };

    const measureStage = () => {
      const mainEl = document.querySelector(".wv-main");
      if (mainEl !== null) {
        const rect = mainEl.getBoundingClientRect();
        colLeft = rect.left;
        colRight = rect.right;
      } else {
        colLeft = Math.max(0, (width - 1020) / 2);
        colRight = width - colLeft;
      }
    };

    const rebuildGrid = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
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

    const drawFrame = (nowMs: number, staticOnly: boolean) => {
      if (!staticOnly) {
        const interval = pointer.active || !settled ? 14 : 46;
        if (nowMs - lastDrawMs < interval) return;
        lastDrawMs = nowMs;
        phase += pointer.active || !settled ? 0.013 : 0.024;
      }

      pointer.energy *= pointer.active ? 0.96 : 0.9;
      ctx.clearRect(0, 0, width, height);
      ctx.font = '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      const isLight = themeRef.current === "light";
      const scrollY = window.scrollY;
      const rSq = HOVER_RADIUS * HOVER_RADIUS;
      let maxMotion = 0;

      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        if (cell === undefined) continue;

        const inWings = cell.x < colLeft - 4 || cell.x > colRight + 4;
        const docY = cell.y + scrollY;
        const inTopBand = docY >= TOP_BAND_START && docY <= TOP_BAND_END;

        if (!inWings && !inTopBand) continue;

        let zoneAlpha = 1;
        if (!inWings && inTopBand) {
          // Smoothly fade the top header strip out before KPI/chart blocks begin.
          const progress = (docY - TOP_BAND_START) / (TOP_BAND_END - TOP_BAND_START);
          zoneAlpha = Math.cos(progress * Math.PI * 0.5) * 0.78;
          if (zoneAlpha <= 0.03) continue;
        }

        const wave =
          Math.sin(cell.col * 0.22 + phase * 1.15 + Math.cos(cell.row * 0.19 - phase * 0.65)) *
            0.5 +
          Math.cos(cell.row * 0.16 - phase * 0.8 + cell.col * 0.09) * 0.5;
        const norm = (wave + 1) * 0.5;

        let hoverStrength = 0;
        if (!staticOnly && (pointer.active || pointer.energy > 0.02)) {
          const dx = cell.x - pointer.x;
          const dy = cell.y - pointer.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < rSq && d2 > 0.1) {
            const d = Math.sqrt(d2);
            const force = 1 - d / HOVER_RADIUS;
            const ease = force * force;
            hoverStrength = ease;
            const inv = 1 / d;
            cell.vx += (dx * inv * 19 * ease + pointer.vx * 0.3 * ease) * 0.18;
            cell.vy += (dy * inv * 19 * ease + pointer.vy * 0.3 * ease) * 0.18;
          }
        }

        if (!staticOnly) {
          cell.vx += -cell.ox * 0.12;
          cell.vy += -cell.oy * 0.12;
          cell.vx *= 0.76;
          cell.vy *= 0.76;
          cell.ox += cell.vx;
          cell.oy += cell.vy;
          const disp = Math.abs(cell.ox) + Math.abs(cell.oy);
          if (disp > maxMotion) maxMotion = disp;
        }

        const idx = Math.min(
          GLYPHS.length - 1,
          Math.max(0, Math.floor((norm * 0.6 + hoverStrength * 0.56) * GLYPHS.length)),
        );
        const ch = GLYPHS[idx] ?? " ";
        if (ch === " ") continue;

        const baseAlpha = (isLight ? 0.075 + norm * 0.11 : 0.085 + norm * 0.13) * zoneAlpha;
        if (hoverStrength > 0.07) {
          const a = Math.min(0.86, baseAlpha + hoverStrength * 0.72);
          ctx.fillStyle = isLight
            ? `rgba(184, 118, 12, ${a.toFixed(3)})`
            : `rgba(242, 179, 61, ${a.toFixed(3)})`;
        } else {
          ctx.fillStyle = isLight
            ? `rgba(42, 58, 86, ${baseAlpha.toFixed(3)})`
            : `rgba(180, 192, 212, ${baseAlpha.toFixed(3)})`;
        }

        ctx.fillText(ch, cell.x + cell.ox, cell.y + cell.oy);
      }

      settled = maxMotion < 0.06 && pointer.energy < 0.03;
    };

    const tick = (nowMs: number) => {
      if (!document.hidden) {
        drawFrame(nowMs, false);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const onPointerMove = (e: PointerEvent) => {
      pointer.vx = (e.clientX - pointer.x) * 0.45;
      pointer.vy = (e.clientY - pointer.y) * 0.45;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
      pointer.energy = 1;
      settled = false;
    };

    const onPointerLeave = () => {
      pointer.active = false;
    };

    const onResize = () => {
      rebuildGrid();
      if (reducedMotion) drawFrame(0, true);
    };

    const onScroll = () => {
      if (reducedMotion) drawFrame(0, true);
    };

    rebuildGrid();
    if (reducedMotion) {
      drawFrame(0, true);
    } else {
      rafId = window.requestAnimationFrame(tick);
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      window.addEventListener("pointerleave", onPointerLeave, { passive: true });
    }
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });

    const ro = new ResizeObserver(measureStage);
    const mainEl = document.querySelector(".wv-main");
    if (mainEl !== null) ro.observe(mainEl);

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className="wv-ascii-canvas" />;
}
