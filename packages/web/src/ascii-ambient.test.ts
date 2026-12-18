// Unit tests for the ASCII ambient margin controller (`ascii-ambient-controller.ts`):
// - static redraw on theme change under prefers-reduced-motion without scheduling rAF
// - dynamic prefers-reduced-motion change listener + unmount cleanup
// - clearing pointer highlight on window leave / blur / mouseout
// - stopping the rAF loop once motion settles (no idle 60fps spin) and when hidden

import { describe, expect, it } from "vitest";
import {
  type AsciiAmbientEnv,
  type AsciiCanvasContext,
  type AsciiCanvasTarget,
  type AsciiMediaQueryList,
  mountAsciiAmbient,
} from "./components/ascii-ambient-controller.ts";

interface DrawCall {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly fillStyle: string;
}

function createHarness(initialReducedMotion: boolean) {
  let reducedMatches = initialReducedMotion;
  let hidden = false;
  let clockMs = 1000;
  let nextRafId = 1;
  const scheduled = new Map<number, (nowMs: number) => void>();
  let totalFramesScheduled = 0;

  const winListeners = new Map<string, Set<(e: unknown) => void>>();
  const docListeners = new Map<string, Set<(e: unknown) => void>>();
  const motionListeners = new Set<(e: { readonly matches: boolean }) => void>();

  let frameDraws: DrawCall[] = [];
  const allFrames: DrawCall[][] = [];

  const ctx: AsciiCanvasContext = {
    font: "",
    textAlign: "center",
    textBaseline: "middle",
    fillStyle: "",
    setTransform() {},
    clearRect() {
      frameDraws = [];
      allFrames.push(frameDraws);
    },
    fillText(text, x, y) {
      frameDraws.push({ text, x, y, fillStyle: ctx.fillStyle });
    },
  };

  const canvas: AsciiCanvasTarget = {
    width: 0,
    height: 0,
    getContext: () => ctx,
  };

  const mql: AsciiMediaQueryList = {
    get matches() {
      return reducedMatches;
    },
    addEventListener(_type, listener) {
      motionListeners.add(listener);
    },
    removeEventListener(_type, listener) {
      motionListeners.delete(listener);
    },
  };

  const env: AsciiAmbientEnv = {
    getSize: () => ({ width: 1440, height: 800, dpr: 1 }),
    getScrollY: () => 0,
    getStageBounds: () => ({ left: 210, right: 1230 }),
    isHidden: () => hidden,
    now: () => clockMs,
    matchReducedMotion: () => mql,
    requestFrame: (cb) => {
      totalFramesScheduled += 1;
      const id = nextRafId++;
      scheduled.set(id, cb);
      return id;
    },
    cancelFrame: (id) => {
      scheduled.delete(id);
    },
    addWindowListener: (type, listener) => {
      const set = winListeners.get(type) ?? new Set();
      set.add(listener);
      winListeners.set(type, set);
    },
    removeWindowListener: (type, listener) => {
      winListeners.get(type)?.delete(listener);
    },
    addDocumentListener: (type, listener) => {
      const set = docListeners.get(type) ?? new Set();
      set.add(listener);
      docListeners.set(type, set);
    },
    removeDocumentListener: (type, listener) => {
      docListeners.get(type)?.delete(listener);
    },
    observeStage: () => () => {},
  };

  const emitWindow = (type: string, event: unknown = {}) => {
    for (const fn of [...(winListeners.get(type) ?? [])]) fn(event);
  };
  const emitDoc = (type: string, event: unknown = {}) => {
    for (const fn of [...(docListeners.get(type) ?? [])]) fn(event);
  };
  const setReducedMotion = (matches: boolean) => {
    reducedMatches = matches;
    for (const fn of [...motionListeners]) fn({ matches });
  };
  const setHidden = (next: boolean) => {
    hidden = next;
    emitDoc("visibilitychange");
  };
  const stepFrame = (dtMs = 16): boolean => {
    const first = scheduled.entries().next();
    if (first.done) return false;
    const [id, cb] = first.value;
    scheduled.delete(id);
    clockMs += dtMs;
    cb(clockMs);
    return true;
  };

  return {
    canvas,
    env,
    allFrames,
    motionListeners,
    winListeners,
    docListeners,
    get pendingFrames() {
      return scheduled.size;
    },
    get totalFramesScheduled() {
      return totalFramesScheduled;
    },
    emitWindow,
    emitDoc,
    setReducedMotion,
    setHidden,
    stepFrame,
  };
}

describe("mountAsciiAmbient", () => {
  it("redraws its static frame on theme change under prefers-reduced-motion without scheduling rAF", () => {
    const h = createHarness(true);
    const ctrl = mountAsciiAmbient(h.canvas, "dark", h.env);

    expect(h.totalFramesScheduled).toBe(0);
    expect(h.allFrames.length).toBe(1);
    const darkFills = h.allFrames[0]?.map((d) => d.fillStyle) ?? [];
    expect(darkFills.some((f) => f.startsWith("rgba(180, 192, 212,"))).toBe(true);

    ctrl.setTheme("light");
    expect(h.totalFramesScheduled).toBe(0);
    expect(h.allFrames.length).toBe(2);
    const lightFills = h.allFrames[1]?.map((d) => d.fillStyle) ?? [];
    expect(lightFills.some((f) => f.startsWith("rgba(42, 58, 86,"))).toBe(true);

    // Pointer motion under reduced motion never starts a frame loop.
    h.emitWindow("pointermove", { clientX: 80, clientY: 160 });
    expect(h.totalFramesScheduled).toBe(0);
    ctrl.destroy();
  });

  it("responds to dynamic prefers-reduced-motion changes and cleans up listeners on unmount", () => {
    const h = createHarness(false);
    const ctrl = mountAsciiAmbient(h.canvas, "dark", h.env);

    expect(h.motionListeners.size).toBe(1);
    h.emitWindow("pointermove", { clientX: 80, clientY: 160 });
    expect(h.pendingFrames).toBe(1);

    // Turning reduced motion on cancels the active rAF and renders a clean static frame.
    h.setReducedMotion(true);
    expect(h.pendingFrames).toBe(0);
    const lastFrame = h.allFrames.at(-1) ?? [];
    expect(lastFrame.some((d) => d.fillStyle.startsWith("rgba(242, 179, 61,"))).toBe(false);

    // Turning reduced motion back off re-enables interactive hover animation.
    h.setReducedMotion(false);
    h.emitWindow("pointermove", { clientX: 80, clientY: 160 });
    expect(h.pendingFrames).toBe(1);

    ctrl.destroy();
    expect(h.pendingFrames).toBe(0);
    expect(h.motionListeners.size).toBe(0);
    for (const set of h.winListeners.values()) expect(set.size).toBe(0);
    for (const set of h.docListeners.values()) expect(set.size).toBe(0);
  });

  it("clears the amber pointer highlight immediately when leaving the window or blurring", () => {
    const h = createHarness(false);
    const ctrl = mountAsciiAmbient(h.canvas, "dark", h.env);

    h.emitWindow("pointermove", { clientX: 80, clientY: 200 });
    expect(h.stepFrame(16)).toBe(true);
    const activeFrame = h.allFrames.at(-1) ?? [];
    expect(activeFrame.some((d) => d.fillStyle.startsWith("rgba(242, 179, 61,"))).toBe(true);

    // Document mouseleave clears highlight immediately.
    h.emitDoc("mouseleave");
    const afterLeave = h.allFrames.at(-1) ?? [];
    expect(afterLeave.some((d) => d.fillStyle.startsWith("rgba(242, 179, 61,"))).toBe(false);

    // Window mouseout with relatedTarget === null also clears highlight.
    h.emitWindow("pointermove", { clientX: 80, clientY: 200 });
    expect(h.stepFrame(16)).toBe(true);
    expect(
      (h.allFrames.at(-1) ?? []).some((d) => d.fillStyle.startsWith("rgba(242, 179, 61,")),
    ).toBe(true);
    h.emitWindow("mouseout", { relatedTarget: null });
    expect(
      (h.allFrames.at(-1) ?? []).some((d) => d.fillStyle.startsWith("rgba(242, 179, 61,")),
    ).toBe(false);

    // Window blur also clears highlight.
    h.emitWindow("pointermove", { clientX: 80, clientY: 200 });
    expect(h.stepFrame(16)).toBe(true);
    h.emitWindow("blur");
    expect(
      (h.allFrames.at(-1) ?? []).some((d) => d.fillStyle.startsWith("rgba(242, 179, 61,")),
    ).toBe(false);

    ctrl.destroy();
  });

  it("stops the rAF loop completely once motion settles and never spins while idle or hidden", () => {
    const h = createHarness(false);
    const ctrl = mountAsciiAmbient(h.canvas, "dark", h.env);

    // Idle at mount: one resting frame drawn, zero rAF scheduled.
    expect(h.allFrames.length).toBe(1);
    expect(h.pendingFrames).toBe(0);

    // Pointer move wakes rAF; advancing without further input settles and stops rAF.
    h.emitWindow("pointermove", { clientX: 90, clientY: 220 });
    expect(h.pendingFrames).toBe(1);

    let steps = 0;
    while (steps < 120 && h.stepFrame(16)) {
      steps += 1;
    }
    expect(steps).toBeGreaterThan(1);
    expect(steps).toBeLessThan(120);
    expect(h.pendingFrames).toBe(0);

    // Hiding the tab cancels any running rAF immediately.
    h.emitWindow("pointermove", { clientX: 90, clientY: 220 });
    expect(h.pendingFrames).toBe(1);
    h.setHidden(true);
    expect(h.pendingFrames).toBe(0);

    ctrl.destroy();
  });
});
