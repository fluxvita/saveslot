// biome-ignore-all lint/correctness/noUnusedVariables: demo.js, the page's other script, uses them.
// New data arriving by itself on an open page (#2084): what decides when it is shown and what moves.
// Plain functions on the DOM, to be read beside the demo; nothing here knows the demo's data.

/** One movement. */
const MOVE_MS = 450;
/** Results that come within this of the first are shown as one. */
const GATHER_MS = 250;
/** More rows than this coming or going at once are not played row by row. */
const MANY_ROWS = 12;

const still = () =>
  document.documentElement.dataset.still === "1" ||
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * When a result is shown. `offer` takes each one as it comes; `show` is called with the latest only:
 * never while the page is hidden, never during a movement, once for several that come close together.
 * What is shown is then compared with what was on the screen, so that a value that changed and changed
 * back in between is no change.
 */
function createGate(
  show,
  { hidden = () => document.hidden, now = () => performance.now(), later = setTimeout } = {},
) {
  let latest;
  let waiting = false;
  let movedAt = Number.NEGATIVE_INFINITY;
  const flush = () => {
    waiting = false;
    if (latest === undefined || hidden()) return;
    const next = latest;
    latest = undefined;
    // `show` says whether anything moved.
    if (show(next.result)) movedAt = now();
  };
  const plan = () => {
    if (waiting || latest === undefined || hidden()) return;
    waiting = true;
    later(flush, Math.max(GATHER_MS, movedAt + MOVE_MS - now()));
  };
  return {
    offer(result) {
      latest = { result };
      plan();
    },
    /** On `visibilitychange`. */
    seen: plan,
  };
}

/**
 * Which row of `after` is which of `before`. The rows of a query have no ID: equal ones are the same,
 * and between two of those, rows in the same order that have half of their cells in common are one that
 * changed. Gives the changes in the order of the screen.
 */
function matchRows(before, after) {
  const key = (r) => JSON.stringify(r);
  const [a, b] = [before.map(key), after.map(key)];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  const [n, m] = [a.length - start - end, b.length - start - end];
  // The longest common subsequence of what is between; a query gives 500 rows at the most.
  const len = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      len[i][j] =
        a[start + i] === b[start + j]
          ? len[i + 1][j + 1] + 1
          : Math.max(len[i + 1][j], len[i][j + 1]);
  const out = [];
  const same = (i, j) => out.push({ kind: "same", from: i, to: j });
  for (let i = 0; i < start; i++) same(i, i);
  let [gone, come] = [[], []];
  const alike = (x, y) => x.filter((v, c) => v === y[c]).length * 2 >= x.length;
  const close = () => {
    // In order: each new one takes the next old one that is like it.
    let g = 0;
    for (const j of come) {
      const at = gone.findIndex((i, k) => k >= g && alike(before[i], after[j]));
      if (at < 0) {
        out.push({ kind: "added", to: j });
        continue;
      }
      for (; g < at; g++) out.push({ kind: "removed", from: gone[g] });
      g = at + 1;
      out.push({ kind: "changed", from: gone[at], to: j });
    }
    for (; g < gone.length; g++) out.push({ kind: "removed", from: gone[g] });
    [gone, come] = [[], []];
  };
  let [i, j] = [0, 0];
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      close();
      same(start + i++, start + j++);
    } else if (j >= m || (i < n && len[i + 1][j] >= len[i][j + 1])) gone.push(start + i++);
    else come.push(start + j++);
  }
  close();
  for (let k = end; k > 0; k--) same(a.length - k, b.length - k);
  return out;
}

/** Plays the mark of `name` (arrival.css) on `el` from its beginning. */
function mark(el, name = "arrived") {
  el.classList.remove(name);
  void el.offsetWidth;
  el.classList.add(name);
  el.addEventListener("animationend", (e) => e.target === el && el.classList.remove(name), {
    once: true,
  });
}

/**
 * Writes `after` in `el`. The text is the new one from the first moment: what is read, copied or found is
 * never a number in between. The old characters are drawn over it by the style sheet (`data-old`).
 */
function swapText(el, before, after) {
  el.textContent = after;
  if (still() || before === after) return;
  const width = Math.max(before.length, after.length);
  const [o, n] = [before.padStart(width), after.padStart(width)];
  el.textContent = "";
  for (let i = 0; i < width; i++) {
    if (o[i] === n[i]) {
      el.append(n[i]);
      continue;
    }
    const ch = document.createElement("span");
    ch.className = "arr-ch";
    ch.dataset.old = o[i];
    const now = document.createElement("span");
    now.textContent = n[i].trim();
    ch.append(now);
    el.append(ch);
  }
  // Back to plain text, so that a double click takes the whole number.
  setTimeout(() => {
    if (el.textContent === after) el.textContent = after;
  }, MOVE_MS + 50);
}

/** Opens or closes a row of a table: a `tr` has no height to animate, the boxes in its cells have. */
function moveRow(tr, opening, done = () => {}) {
  if (still()) return done();
  const boxes = [...tr.querySelectorAll(":scope > td > .arr-in")];
  const full = boxes.map((b) => b.offsetHeight);
  const [shut, open] = [
    { height: "0px", opacity: 0 },
    (i) => ({ height: `${full[i]}px`, opacity: 1 }),
  ];
  const all = boxes.map(
    (b, i) =>
      b.animate(opening ? [shut, open(i)] : [open(i), shut], {
        duration: MOVE_MS,
        // A row that goes is seen marked first.
        delay: opening ? 0 : 250,
        easing: "cubic-bezier(.2,.7,.2,1)",
        fill: "both",
      }).finished,
  );
  Promise.all(all).then(
    () => {
      if (opening) for (const b of boxes) for (const x of b.getAnimations()) x.cancel();
      done();
    },
    () => {},
  );
}

/** How long somebody is taken to be at a place, in ms: a page is left open with the pointer on it. */
const AT_IT = {
  /** Since the pointer last moved. */
  pointer: 5_000,
  /** Since the last key or click on the page, for the place that has the focus. */
  focus: 30_000,
};
const last = { pointer: Number.NEGATIVE_INFINITY, focus: Number.NEGATIVE_INFINITY };
let lastPlace = "";
// When the page moves under a pointer that is still, a browser sends events for it all the same: only
// another place on the screen is a movement.
document.addEventListener(
  "pointermove",
  (e) => {
    const place = `${e.screenX},${e.screenY}`;
    if (place !== lastPlace) last.pointer = performance.now();
    lastPlace = place;
  },
  { capture: true, passive: true },
);
document.addEventListener(
  "wheel",
  () => {
    last.pointer = performance.now();
  },
  { capture: true, passive: true },
);
for (const e of ["keydown", "pointerdown"])
  document.addEventListener(
    e,
    () => {
      last.focus = performance.now();
    },
    true,
  );

const leftOf = (what) => last[what] + AT_IT[what] - performance.now();
/** In how many ms the next of the two is over; undefined with neither. For looking again at what waits. */
function untilNotAtIt() {
  const left = [leftOf("pointer"), leftOf("focus")].filter((x) => x > 0);
  return left.length === 0 ? undefined : Math.min(...left);
}

/** What the person is at: the row or block under the pointer, and what has the focus, for a while. */
function anchors() {
  const found = [];
  const over =
    leftOf("pointer") > 0 && matchMedia("(hover: hover)").matches
      ? [...document.querySelectorAll(":hover")].at(-1)
      : undefined;
  for (const el of [over, leftOf("focus") > 0 ? document.activeElement : undefined]) {
    const at = el?.closest?.("tr, [data-block]");
    if (at) found.push(at);
  }
  return found;
}

/**
 * Whether something coming or going at `el` would move what the person is at, or take it away: what is
 * below it, or in a block of which they are at the head, does not.
 */
function wouldMove(el) {
  const top = el.getBoundingClientRect().top;
  return anchors().some(
    (x) => x === el || (!x.contains(el) && top < x.getBoundingClientRect().bottom - 1),
  );
}
