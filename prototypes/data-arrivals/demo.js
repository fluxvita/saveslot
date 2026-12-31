// The demo's page: a number, a line and a table that take in results through arrival.js.
const $ = (id) => document.getElementById(id);
const money = (n) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---- the made-up service ----
let ledger = [
  ["12-30", "早班咖啡", "餐饮", 64],
  ["12-29", "青石书店", "图书", 286],
  ["12-28", "南门超市", "日用", 100],
  ["12-28", "旧城修鞋", "其他", 152.5],
  ["12-27", "河岸面馆", "餐饮", 120],
  ["12-26", "山行户外", "运动", 215],
];
const earlier = [
  ["12-18", 142],
  ["12-19", 88],
  ["12-20", 265],
  ["12-21", 310],
  ["12-22", 96],
  ["12-23", 74],
  ["12-24", 188],
  ["12-25", 342],
];
const shops = [
  ["晨光菜场", "日用", 128],
  ["北窗花店", "其他", 76],
  ["小满面包", "餐饮", 38.5],
  ["长桥影院", "其他", 90],
  ["东巷水果", "日用", 52],
];
let turn = 0;
const does = {
  add() {
    const [shop, kind, n] = shops[turn++ % shops.length];
    ledger = [["12-31", shop, kind, n], ...ledger].slice(0, 12);
  },
  edit() {
    const i = Math.min(ledger.length - 1, 2);
    ledger = ledger.map((r, k) =>
      k === i ? [r[0], r[1], r[2], r[3] >= 200 ? r[3] - 100 : r[3] + 100] : r,
    );
  },
  remove() {
    if (ledger.length > 2) ledger = ledger.filter((_, k) => k !== 1);
  },
  none() {},
};
function evaluate() {
  const days = new Map(earlier);
  for (const [day, , , n] of [...ledger].reverse()) days.set(day, (days.get(day) ?? 0) + n);
  const line = [...days];
  return {
    total: 1912 + line.reduce((x, [, n]) => x + n, 0),
    line,
    rows: ledger.map((r) => [r[0], r[1], r[2], money(r[3])]),
  };
}

// ---- the blocks: each compares with what it shows, and says whether it changed ----
let shownTotal;
function showTotal(next, arrives) {
  const before = shownTotal;
  shownTotal = next;
  if (before === next) return false;
  if (!arrives) $("total").textContent = money(next);
  else {
    swapText($("total"), money(before), money(next));
    mark($("total"));
    $("delta").textContent = `${next > before ? "+" : "−"}${money(Math.abs(next - before))}`;
    mark($("delta"));
  }
  return true;
}

let shownLine;
let frame;
/** Points are the same by their day. A new one comes out of the one before it. */
function showLine(next, arrives) {
  const before = shownLine;
  shownLine = next;
  if (before && JSON.stringify(before) === JSON.stringify(next)) return false;
  const [L, R, T, B] = [40, 624, 14, 140];
  const top = 500;
  const place = (pts) =>
    new Map(
      pts.map(([d, v], i) => [
        d,
        [L + ((R - L) * i) / Math.max(1, pts.length - 1), B - ((B - T) * v) / top],
      ]),
    );
  const [from, to] = [place(before ?? next), place(next)];
  const was = new Map(before ?? next);
  const changed = next.filter(([d, v]) => was.get(d) !== v).map(([d]) => d);
  let last = [...from.values()][0];
  const start = new Map(
    next.map(([d]) => {
      last = from.get(d) ?? last;
      return [d, last];
    }),
  );
  const draw = (p, ring) => {
    const at = next.map(([d]) => {
      const [a, b] = [start.get(d), to.get(d)];
      return [a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p, d];
    });
    $("line").innerHTML =
      [0, 250, 500]
        .map((v) => {
          const y = B - ((B - T) * v) / top;
          return `<line x1="${L}" x2="${R}" y1="${y}" y2="${y}" stroke="var(--ssui-line-1)"/><text x="${L - 8}" y="${y + 4}" text-anchor="end">${v}</text>`;
        })
        .join("") +
      at
        .filter((_, i) => i % 3 === 0)
        .map(([x, , d]) => `<text x="${x}" y="162" text-anchor="middle">${d}</text>`)
        .join("") +
      `<polyline points="${at.map(([x, y]) => `${x},${y}`).join(" ")}" fill="none" stroke="var(--ssui-ink)" stroke-width="2" stroke-linejoin="round"/>` +
      (ring === undefined
        ? ""
        : at
            .filter(([, , d]) => changed.includes(d))
            .map(
              ([x, y]) =>
                (ring.wave < 1
                  ? `<circle cx="${x}" cy="${y}" r="${6 + 15 * ring.wave}" fill="none" stroke="rgb(var(--arr-tint))" stroke-width="2" opacity="${1 - ring.wave}"/>`
                  : "") +
                `<circle cx="${x}" cy="${y}" r="6" fill="rgb(var(--arr-tint))" stroke="var(--ssui-card)" stroke-width="2" opacity="${ring.dot}"/>`,
            )
            .join(""));
  };
  cancelAnimationFrame(frame);
  if (!arrives) {
    draw(1);
    return true;
  }
  const began = performance.now();
  const quiet = still();
  const step = () => {
    const t = performance.now() - began;
    const p = quiet ? 1 : 1 - (1 - Math.min(1, t / MOVE_MS)) ** 3;
    const dot = quiet ? (t < 4000 ? 1 : 0) : t < 500 ? 1 : Math.max(0, 1 - (t - 500) / 2100);
    draw(p, dot > 0 ? { wave: quiet ? 1 : Math.min(1, t / 900), dot } : undefined);
    if (dot > 0) frame = requestAnimationFrame(step);
  };
  step();
  return true;
}

let shownRows = [];
let wantedRows;
const trs = () => [...$("rows").children].filter((x) => !x.classList.contains("arr-goes"));
function rowOf(cells) {
  const tr = document.createElement("tr");
  cells.forEach((c, i) => {
    const td = tr.insertCell();
    td.innerHTML = `<div class="arr-in"><div${i === 3 ? ' class="num"' : ""}></div></div>`;
    const at = document.createElement(i === 1 ? "button" : "span");
    at.className = i === 1 ? "name c" : "c";
    at.textContent = c;
    td.firstChild.firstChild.append(at);
  });
  return tr;
}
/** `now`: also what would move what the person is at. */
function showRows(next, arrives, now = false) {
  wantedRows = next;
  const steps = matchRows(shownRows, next);
  const old = trs();
  const moves = steps.filter((x) => x.kind === "added" || x.kind === "removed");
  if (!arrives || moves.length > MANY_ROWS) {
    if (moves.length === 0 && steps.every((x) => x.kind === "same")) return false;
    $("rows").replaceChildren(...next.map(rowOf));
    shownRows = next;
    hold(0);
    if (arrives) mark($("tablecard"));
    return true;
  }
  // A cell changes where it is, whatever the person is at.
  let changed = false;
  for (const { kind, from, to } of steps)
    if (kind === "changed") {
      changed = true;
      next[to].forEach((c, i) => {
        if (c === shownRows[from][i]) return;
        const cell = old[from].cells[i].querySelector(".c");
        swapText(cell, shownRows[from][i], c);
        mark(cell);
      });
    }
  // A row that comes is where the one after it is now.
  const placeOf = (k) => {
    for (let i = k; i < steps.length; i++)
      if (steps[i].from !== undefined) return old[steps[i].from];
    return undefined;
  };
  const waits =
    !now &&
    steps.some(
      (x, k) =>
        (x.kind === "added" || x.kind === "removed") &&
        wouldMove(placeOf(k) ?? $("tablecard").nextElementSibling),
    );
  if (waits) {
    const cells = new Map(
      steps.filter((x) => x.kind === "changed").map((x) => [x.from, next[x.to]]),
    );
    shownRows = shownRows.map((r, i) => cells.get(i) ?? r);
    hold(moves.length);
    return changed;
  }
  hold(0);
  steps.forEach((x, k) => {
    if (x.kind === "added") {
      const tr = rowOf(next[x.to]);
      const before = placeOf(k);
      if (before) before.before(tr);
      else $("rows").append(tr);
      mark(tr);
      moveRow(tr, true);
    } else if (x.kind === "removed") {
      const tr = old[x.from];
      tr.classList.add("arr-goes");
      tr.inert = true;
      tr.ariaHidden = "true";
      moveRow(tr, false, () => tr.remove());
    }
  });
  const gone = moves.filter((x) => x.kind === "removed").length;
  // Without motion nothing else tells that a row went.
  if (gone > 0 && still()) {
    $("removed").textContent = `少了 ${gone} 条`;
    mark($("removed"));
  }
  shownRows = next;
  return changed || moves.length > 0;
}
let again;
function hold(n) {
  $("held").hidden = n === 0;
  $("held").textContent = `有 ${n} 处增减，稍后显示`;
  clearTimeout(again);
  // What waits is looked at again when the pointer or the focus stops to count; `showRows` then shows it
  // or comes back here.
  if (n > 0) again = setTimeout(release, (untilNotAtIt() ?? 0) + 20, false);
}
const release = (now) => {
  if (!$("held").hidden) showRows(wantedRows, true, now);
};
$("held").onclick = () => release(true);
for (const e of ["pointerover", "focusin", "focusout"])
  document.addEventListener(e, () => setTimeout(release, 150, false));
document.documentElement.addEventListener("pointerleave", () => setTimeout(release, 150, false));

// ---- taking results in ----
window.shows = 0;
function show(r, arrives = true) {
  const what = [
    showTotal(r.total, arrives) && "12 月支出",
    showLine(r.line, arrives) && "每日支出",
    showRows(r.rows, arrives) && "最近的记录",
  ].filter(Boolean);
  if (what.length === 0 || !arrives) return false;
  window.shows++;
  $("fresh").textContent = "刚刚更新";
  // Once for the whole arrival, in one sentence.
  $("live").textContent = `数据已更新：${what.join("、")}有变化。`;
  return true;
}
let away = false;
const gate = createGate(show, { hidden: () => away || document.hidden });
document.addEventListener("visibilitychange", gate.seen);
const come = (what) => {
  if (what === "burst") {
    for (const [i, x] of ["add", "edit", "add", "remove"].entries()) setTimeout(come, i * 60, x);
    return;
  }
  does[what]();
  gate.offer(evaluate());
};
const names = ["add", "edit", "remove", "burst", "none"];
for (const b of document.querySelectorAll("[data-do]")) b.onclick = () => come(b.dataset.do);
addEventListener("keydown", (e) => names[e.key - 1] && come(names[e.key - 1]));
const toggle = (b, on) => b.setAttribute("aria-pressed", String(on));
$("away").onclick = () => {
  away = !away;
  toggle($("away"), away);
  document.querySelector("main").style.opacity = away ? 0.35 : 1;
  if (!away) gate.seen();
};
$("still").onclick = () => {
  const d = document.documentElement.dataset;
  d.still = d.still === "1" ? "" : "1";
  toggle($("still"), d.still === "1");
};
$("theme").onclick = () => {
  const d = document.documentElement.dataset;
  d.theme = d.theme === "dark" ? "light" : "dark";
};
show(evaluate(), false);
