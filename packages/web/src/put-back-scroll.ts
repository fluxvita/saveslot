// Puts a page back at the place it was scrolled to when it was left (./left-as.ts).

/** What stops putting the page where it was: the person moves it, or uses it. */
const MOVES = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
/** A place that no longer exists, of a page that got shorter, is given up. */
const GIVE_UP_MS = 15_000;
const STEADY_MS = 1_000;

/**
 * Scrolls to `top` as the page grows to be that long, and keeps it there while what is above still
 * changes its height (a chart that is drawn later). Gives the function that stops it.
 */
export function putBackScroll(top: number): () => void {
  if (top <= 0) return () => {};
  let steady: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(steady);
    clearTimeout(end);
    sizes.disconnect();
    for (const x of MOVES) window.removeEventListener(x, stop, true);
  };
  const sizes = new ResizeObserver(() => {
    window.scrollTo({ top });
    clearTimeout(steady);
    if (Math.abs(window.scrollY - top) < 2) steady = setTimeout(stop, STEADY_MS);
  });
  const end = setTimeout(stop, GIVE_UP_MS);
  for (const x of MOVES) window.addEventListener(x, stop, true);
  sizes.observe(document.body);
  return stop;
}
