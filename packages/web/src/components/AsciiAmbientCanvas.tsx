// Decorative ASCII character field on the page margins and top header band.
// Delegates animation lifecycle to `mountAsciiAmbient` (`ascii-ambient-controller.ts`).
// Strict CSP safe: bundled Canvas 2D only, zero external assets or inline styles.

import { useEffect, useRef } from "react";
import type { ThemeMode } from "../blocks/chart-theme.ts";
import {
  type AsciiAmbientController,
  type AsciiAmbientEnv,
  type AsciiCanvasTarget,
  mountAsciiAmbient,
} from "./ascii-ambient-controller.ts";

function browserEnv(): AsciiAmbientEnv {
  return {
    getSize: () => ({
      width: Math.max(1, window.innerWidth),
      height: Math.max(1, window.innerHeight),
      dpr: Math.min(window.devicePixelRatio || 1, 2),
    }),
    getScrollY: () => window.scrollY,
    getStageBounds: () => {
      const mainEl = document.querySelector(".wv-main");
      if (mainEl === null) return null;
      const rect = mainEl.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    },
    isHidden: () => document.hidden,
    now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    matchReducedMotion: () =>
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null,
    requestFrame: (cb) => window.requestAnimationFrame(cb),
    cancelFrame: (id) => window.cancelAnimationFrame(id),
    addWindowListener: (type, listener, options) =>
      window.addEventListener(type, listener as EventListener, options),
    removeWindowListener: (type, listener) =>
      window.removeEventListener(type, listener as EventListener),
    addDocumentListener: (type, listener, options) =>
      document.addEventListener(type, listener as EventListener, options),
    removeDocumentListener: (type, listener) =>
      document.removeEventListener(type, listener as EventListener),
    observeStage: (cb) => {
      if (typeof ResizeObserver !== "function") return () => {};
      const mainEl = document.querySelector(".wv-main");
      if (mainEl === null) return () => {};
      const ro = new ResizeObserver(cb);
      ro.observe(mainEl);
      return () => ro.disconnect();
    },
  };
}

export function AsciiAmbientCanvas({ theme }: { readonly theme: ThemeMode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<AsciiAmbientController | null>(null);
  const initialThemeRef = useRef<ThemeMode>(theme);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const controller = mountAsciiAmbient(
      canvas as unknown as AsciiCanvasTarget,
      initialThemeRef.current,
      browserEnv(),
    );
    controllerRef.current = controller;
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.setTheme(theme);
  }, [theme]);

  return <canvas ref={canvasRef} className="wv-ascii-canvas" aria-hidden="true" tabIndex={-1} />;
}
