// biome-ignore-all lint/correctness/noUnusedVariables: demo.js, the page's other script, uses them.
// The picture of an Artifact (#2085), drawn on a canvas: what is shown in the preview is what is saved.
// It knows numbers and charts, and nothing of the page they are from.
//
//   number: { id, name, value, unit }                     `value` is the text the page shows
//   chart:  { id, name, kind, unit, points, format?, before? }
//           kind: "bars" | "line" (over time) | "ranked"; points: [label, value][]
//           before: { name, points } and `period`: the same series a year earlier, for "compare"

const SIZES = { portrait: [1080, 1440], landscape: [1600, 1000] };
const FOOT = 208;
const FONT = '-apple-system, "PingFang SC", "Noto Sans SC", sans-serif';
// Those of the tokens; a style sets them once there are styles (#1700).
const INKS = {
  light: {
    page: "#fafaf8",
    card: "#ffffff",
    ink: "#161a2b",
    soft: "#525666",
    line: "rgba(22,26,43,.10)",
    mark: "#161a2b",
    before: "#b9bdc7",
    most: "#d9951a",
    wash: "rgba(22,26,43,.07)",
  },
  dark: {
    page: "#060708",
    card: "#0b0c0e",
    ink: "#f2f2ee",
    soft: "#9da2ae",
    line: "rgba(255,255,255,.13)",
    mark: "#ecece7",
    before: "#5a606c",
    most: "#f2b33d",
    wash: "rgba(236,236,231,.10)",
  },
};

const sumOf = (points) => points.reduce((n, [, v]) => n + v, 0);
const plain = (v) => v.toLocaleString("en-US", { maximumFractionDigits: 1 });
const shown = (chart, v) => (chart.format ?? plain)(v);

/** Which layouts these numbers and charts have enough for, in the order they are offered. */
function layoutsFor(numbers, charts) {
  const out = [];
  if (numbers.length >= 1 && charts.length >= 1) out.push("number");
  if (charts.some((c) => c.before !== undefined)) out.push("compare");
  if (numbers.length >= 3 && charts.length >= 2) out.push("overview");
  return out;
}

/**
 * Draws a picture and says where its parts are. `numbers` and `charts` are those chosen, in the order of
 * their places; a layout takes the first ones it has room for. `code` is the QR code as rows of 0 and 1,
 * absent for a page that is not public.
 */
function drawPicture(
  canvas,
  { layout, shape, theme, title, asOf, numbers, charts, compared, code },
) {
  const [W, H] = SIZES[shape];
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d");
  const ink = INKS[theme];
  const wide = shape === "landscape";
  const P = wide ? 80 : 72;
  const bottom = H - FOOT;
  /** Where each part that can be changed is, in pixels of the picture. */
  const slots = [];
  /** Every text as drawn, for the tests: none may cover another or leave the picture. */
  const texts = [];

  const font = (size, weight) => {
    c.font = `${weight} ${size}px ${FONT}`;
  };
  const cut = (s, max) => {
    if (c.measureText(s).width <= max) return s;
    const all = [...s];
    while (all.length > 1 && c.measureText(`${all.join("").trimEnd()}…`).width > max) all.pop();
    return `${all.join("").trimEnd()}…`;
  };
  /** `y` is the baseline. Gives the width. */
  const text = (s, x, y, { size, weight = 400, color = ink.ink, align = "left", max = W }) => {
    font(size, weight);
    const t = cut(s, max);
    const w = c.measureText(t).width;
    c.fillStyle = color;
    c.textAlign = align;
    c.fillText(t, x, y);
    const left = align === "left" ? x : align === "right" ? x - w : x - w / 2;
    texts.push({ text: t, x: left, y: y - size * 0.76, w, h: size * 0.8 });
    return w;
  };
  /** At most `lines` lines, broken between words or Chinese characters. Gives the last baseline. */
  const paragraph = (s, x, y, max, lines, style) => {
    font(style.size, style.weight);
    const parts = [...new Intl.Segmenter("zh", { granularity: "word" }).segment(s)].map(
      (p) => p.segment,
    );
    const rows = [""];
    for (const part of parts) {
      const row = rows[rows.length - 1];
      if (row !== "" && c.measureText(row + part).width > max && rows.length < lines) {
        rows.push(part.trimStart());
      } else rows[rows.length - 1] = row + part;
    }
    let at = y;
    rows.forEach((row, i) => {
      at = y + i * style.size * 1.3;
      text(row, x, at, { ...style, max });
    });
    return at;
  };
  const box = (x, y, w, h, r, fill, stroke) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = 2;
      c.stroke();
    }
  };
  const rule = (x0, x1, y) => {
    c.fillStyle = ink.line;
    c.fillRect(x0, y - 1, x1 - x0, 2);
  };
  const path = (points, color, width) => {
    c.beginPath();
    for (const [x, y] of points) c.lineTo(x, y);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineJoin = "round";
    c.lineCap = "round";
    c.stroke();
  };
  const dot = (x, y, around) => {
    c.beginPath();
    c.arc(x, y, 11, 0, Math.PI * 2);
    c.fillStyle = ink.most;
    c.fill();
    c.strokeStyle = around;
    c.lineWidth = 4;
    c.stroke();
  };

  /** Labels under a time axis: all of them, or every nth so that they stay apart. */
  const underAxis = (points, at, y, size) => {
    font(size, 400);
    const room = at(1) - at(0);
    const widest = Math.max(...points.map(([l]) => c.measureText(l).width));
    const every = Math.max(1, Math.ceil((widest + size * 0.5) / room));
    points.forEach(([l], i) => {
      if (i % every === 0) text(l, at(i), y, { size, color: ink.soft, align: "center" });
    });
  };
  const bars = (chart, x, y, w, h, size) => {
    const { points } = chart;
    const step = w / points.length;
    const bar = Math.min(step * 0.62, 72);
    const base = y + h - size * 1.9;
    const top = y + size * 1.7;
    const most = Math.max(...points.map(([, v]) => v));
    const at = (i) => x + step * (i + 0.5);
    rule(x, x + w, base);
    const best = points.findIndex(([, v]) => v === most);
    // The largest, the first and the last have their number, as far as these stay apart.
    const named = [];
    for (const i of [best, points.length - 1, 0]) {
      font(size, i === best ? 600 : 400);
      const half = c.measureText(shown(chart, points[i][1])).width / 2 + size * 0.2;
      if (named.every((n) => Math.abs(at(n.i) - at(i)) > n.half + half)) named.push({ i, half });
    }
    points.forEach(([, v], i) => {
      const tall = most > 0 ? ((base - top) * Math.max(0, v)) / most : 0;
      c.beginPath();
      c.roundRect(at(i) - bar / 2, base - tall, bar, tall, [
        Math.min(5, tall),
        Math.min(5, tall),
        0,
        0,
      ]);
      c.fillStyle = i === best ? ink.most : ink.mark;
      c.fill();
      if (named.some((n) => n.i === i))
        text(shown(chart, v), at(i), base - tall - size * 0.5, {
          size,
          weight: i === best ? 600 : 400,
          color: i === best ? ink.ink : ink.soft,
          align: "center",
        });
    });
    underAxis(points, at, y + h - size * 0.3, size);
  };
  const line = (chart, x, y, w, h, size, around) => {
    const { points } = chart;
    const values = points.map(([, v]) => v);
    const [low, high] = [Math.min(...values), Math.max(...values)];
    font(size, 400);
    const names = [low, high].map((v) => shown(chart, v));
    const left = x + Math.max(...names.map((n) => c.measureText(n).width)) + size * 0.8;
    font(size * 1.1, 600);
    const latest = shown(chart, values.at(-1));
    const right = x + w - c.measureText(latest).width - 30;
    const [top, base] = [y + size, y + h - size * 3];
    const X = (i) => left + ((right - left) * i) / Math.max(1, points.length - 1);
    const Y = (v) =>
      high === low ? (top + base) / 2 : base - ((base - top) * (v - low)) / (high - low);
    // The lowest and the highest are named at the side: the axis does not begin at zero.
    for (const [v, n] of high === low
      ? [[low, names[0]]]
      : [
          [low, names[0]],
          [high, names[1]],
        ]) {
      rule(left, right, Y(v));
      text(n, x, Y(v) + size * 0.35, { size, color: ink.soft });
    }
    path(
      points.map(([, v], i) => [X(i), Y(v)]),
      ink.mark,
      6,
    );
    const end = [X(points.length - 1), Y(values.at(-1))];
    dot(...end, around);
    text(latest, end[0] + 22, end[1] + size * 0.4, { size: size * 1.1, weight: 600 });
    underAxis(points, X, y + h - size * 0.3, size);
  };
  const ranked = (chart, x, y, w, h, size) => {
    const all = [...chart.points].sort((a, b) => b[1] - a[1]);
    const rows = Math.max(1, Math.min(6, all.length, Math.floor(h / (size * 2.7))));
    const list = all.length > rows ? all.slice(0, rows - 1) : all;
    // What has no row of its own is said, not dropped.
    const rest = all.slice(list.length);
    if (rest.length > 0) list.push([`其余 ${rest.length} 项`, sumOf(rest)]);
    const step = Math.min(h / list.length, size * 4.6);
    const most = Math.max(...list.map(([, v]) => v));
    const from = y + (h - step * list.length) / 2;
    list.forEach(([l, v], i) => {
      const value = `${shown(chart, v)} ${chart.unit}`;
      const at = from + i * step + (step - size * 1.9) / 2 + size * 0.8;
      const taken = text(value, x + w, at, { size, align: "right" });
      text(l, x, at, { size, color: ink.soft, max: w - taken - size });
      const thick = size * 0.62;
      box(x, at + size * 0.4, w, thick, 4, ink.wash);
      if (v > 0) box(x, at + size * 0.4, (w * v) / most, thick, 4, i === 0 ? ink.most : ink.mark);
    });
  };
  const chartIn = (chart, x, y, w, h, size, around = ink.page) =>
    ({ bars, line, ranked })[chart.kind](chart, x, y, w, h, size, around);

  /** A number as large as `size`, smaller where it would not fit. `y` is the baseline. */
  const large = ({ value, unit }, x, y, max, size) => {
    const width = (s) => {
      font(s, 650);
      const w = c.measureText(value).width;
      font(s * 0.26, 500);
      return w + s * 0.1 + c.measureText(unit).width;
    };
    const fit = Math.min(size, (size * max) / width(size));
    const w = text(value, x, y, { size: fit, weight: 650 });
    text(unit, x + w + fit * 0.1, y, { size: fit * 0.26, weight: 500, color: ink.soft });
    return width(fit);
  };
  const slot = (kind, index, x, y, w, h) => slots.push({ kind, index, x, y, w, h });
  const heading = { size: wide ? 40 : 46, weight: 600 };

  c.fillStyle = ink.page;
  c.fillRect(0, 0, W, H);

  if (layout === "number") {
    const [n, ch] = [numbers[0], charts[0]];
    const small = wide ? 25 : 30;
    if (wide) {
      const col = 430;
      paragraph(title, P, 106, col, 3, heading);
      const base = bottom - 90;
      const w = large(n, P, base, col, 138);
      text(n.name, P, base - 128, { size: small, color: ink.soft, max: col });
      slot("number", 0, P - 16, base - 166, Math.max(w, 200) + 32, 200);
      const x = P + col + 70;
      text(ch.name, x, 106, { size: small, color: ink.soft, max: W - P - x });
      chartIn(ch, x, 136, W - P - x, bottom - 136 - 60, 23);
      slot("chart", 0, x - 20, 66, W - P - x + 40, bottom - 66 - 40);
    } else {
      const y = paragraph(title, P, 118, W - 2 * P, 2, heading);
      text(n.name, P, y + 74, { size: small, color: ink.soft, max: W - 2 * P });
      const w = large(n, P, y + 220, W - 2 * P, 168);
      slot("number", 0, P - 20, y + 34, Math.max(w, 240) + 40, 216);
      const from = y + 318;
      text(ch.name, P, from, { size: small, color: ink.soft, max: W - 2 * P });
      chartIn(ch, P, from + 24, W - 2 * P, bottom - from - 24 - 56, 25);
      slot("chart", 0, P - 20, from - 44, W - 2 * P + 40, bottom - from + 44 - 36);
    }
  }

  if (layout === "compare") {
    // One choice: the number is that of the line, so that the two cannot disagree.
    const ch = compared;
    const run = (points) => {
      let n = 0;
      return points.map(([, v]) => (n += v));
    };
    const [now, then] = [run(ch.points), run(ch.before.points)];
    const size = wide ? 23 : 26;
    const most = Math.max(now.at(-1), then.at(-1));
    font(size * 1.1, 600);
    const side = Math.max(
      ...[ch.period, ch.before.name, plain(most)].map((s) => c.measureText(s).width),
    );
    const y0 = paragraph(title, P, wide ? 102 : 118, wide ? 620 : W - 2 * P, wide ? 1 : 2, heading);
    // The chart is by month and this is all of it, so the words say which.
    text(`${ch.name}，累计`, P, y0 + (wide ? 50 : 74), {
      size: wide ? 25 : 30,
      color: ink.soft,
      max: 620,
    });
    const base = y0 + (wide ? 160 : 204);
    const w = large({ value: plain(now.at(-1)), unit: ch.unit }, P, base, 620, wide ? 120 : 150);
    const d = now.at(-1) - then.at(-1);
    const said =
      d === 0
        ? `和 ${ch.before.name}一样`
        : `比 ${ch.before.name}${d > 0 ? "多" : "少"} ${plain(Math.abs(d))} ${ch.unit}`;
    text(said, P, base + (wide ? 48 : 56), { size: wide ? 25 : 30, color: ink.soft, max: 620 });
    const [left, right] = [P, W - P - side - 22];
    const [top, floor] = [wide ? 130 : base + 130, bottom - size * 2.6];
    const X = (i) => left + ((right - left) * i) / Math.max(1, now.length - 1);
    const Y = (v) => floor - ((floor - top) * v) / most;
    const unit = 10 ** Math.floor(Math.log10(most / 3));
    const step = [1, 2, 4, 5, 10].map((k) => k * unit).find((k) => most / k <= 4);
    for (let v = step; v < most; v += step) {
      // Not behind the words at the top left.
      if (Y(v) - size * 1.4 < base + 70) continue;
      rule(left, right, Y(v));
      text(plain(v), left, Y(v) - size * 0.4, { size: size * 0.86, color: ink.soft });
    }
    const pts = (a) => a.map((v, i) => [X(i), Y(v)]);
    c.beginPath();
    for (const [x, y] of [...pts(now), [right, floor], [left, floor]]) c.lineTo(x, y);
    c.fillStyle = ink.wash;
    c.fill();
    path(pts(then), ink.before, 4);
    path(pts(now), ink.mark, 6);
    dot(right, Y(now.at(-1)), ink.page);
    // The two names at the end, apart from each other also where the lines end close together.
    const apart = size * 2.9;
    let [a, b] = [Y(now.at(-1)), Y(then.at(-1))];
    if (Math.abs(a - b) < apart) {
      const [mid, up] = [Math.max((a + b) / 2, 60 + apart / 2), a <= b ? 1 : -1];
      [a, b] = [mid - (up * apart) / 2, mid + (up * apart) / 2];
    }
    text(ch.period, right + 22, a + size * 0.1, { size: size * 1.1, weight: 600 });
    text(plain(now.at(-1)), right + 22, a + size * 1.35, { size, color: ink.soft });
    text(ch.before.name, right + 22, b + size * 0.1, { size: size * 1.1 });
    text(plain(then.at(-1)), right + 22, b + size * 1.35, { size, color: ink.soft });
    underAxis(ch.points, X, bottom - size * 0.9, size);
    slot("compare", 0, P - 20, y0 + 16, Math.max(w, 420) + 40, base + (wide ? 66 : 78) - y0 - 16);
  }

  if (layout === "overview") {
    const small = wide ? 22 : 25;
    const card = (i, x, y, w, h) => {
      const ch = charts[i];
      box(x, y, w, h, 14, ink.card, ink.line);
      text(ch.name, x + 34, y + 56, { size: small + 1, weight: 600, max: w - 110 });
      chartIn(ch, x + 34, y + 76, w - 68, h - 76 - 26, wide ? 22 : 23, ink.card);
      slot("chart", i, x, y, w, h);
    };
    const three = (x, y, col, size) => {
      numbers.slice(0, 3).forEach((n, i) => {
        const at = x + i * col;
        text(n.name, at, y, { size: small, color: ink.soft, max: col - 24 });
        font(size, 650);
        const fit = Math.min(size, (size * (col - 24)) / c.measureText(n.value).width);
        text(n.value, at, y + size * 1.12, { size: fit, weight: 650 });
        text(n.unit, at, y + size * 1.12 + small * 1.5, {
          size: small - 2,
          color: ink.soft,
          max: col - 24,
        });
        slot("number", i, at - 14, y - small - 10, col - 6, size * 1.12 + small * 3 + 8);
      });
    };
    if (wide) {
      const col = 236;
      const x = W - P - 3 * col + 24;
      paragraph(title, P, 98, x - P - 40, 3, heading);
      three(x, 82, col, 58);
      const y = 236;
      card(0, P, y, 910, bottom - y - 44);
      card(1, P + 938, y, W - 2 * P - 938, bottom - y - 44);
    } else {
      const y = paragraph(title, P, 108, W - 2 * P, 2, heading);
      three(P, y + 76, (W - 2 * P + 24) / 3, 66);
      const from = y + 220;
      const room = bottom - from - 44 - 28;
      card(0, P, from, W - 2 * P, Math.round(room * 0.54));
      card(1, P, from + Math.round(room * 0.54) + 28, W - 2 * P, Math.round(room * 0.46));
    }
  }

  // The strip at the foot: the mark, when the data is of, and the code of a page that is public.
  c.fillStyle = ink.card;
  c.fillRect(0, bottom, W, FOOT);
  rule(0, W, bottom + 1);
  const m = (wide ? 44 : 50) / 23;
  const my = bottom + (FOOT - 23 * m) / 2;
  for (const [x, y, w, h, fill] of [
    [0, 0, 15, 7, "#bcaaf2"],
    [16, 0, 7, 15, "#92daa8"],
    [8, 8, 7, 7, "#f2b33d"],
    [0, 8, 7, 15, "#8dcfe7"],
    [8, 16, 15, 7, "#f9806b"],
  ])
    box(P + x * m, my + y * m, w * m, h * m, 2 * m, fill);
  const tx = P + 23 * m + 20;
  text("SaveSlot", tx, bottom + FOOT / 2 - 6, { size: wide ? 26 : 30, weight: 600 });
  text(`数据截至 ${asOf}`, tx, bottom + FOOT / 2 + 28, { size: wide ? 20 : 23, color: ink.soft });
  if (code !== undefined) {
    // Whole pixels for each module and a white border of 4: both are what a reader needs.
    const px = Math.floor((FOOT - 16) / (code.length + 8));
    const side = px * (code.length + 8);
    const [x, y] = [W - P - side, bottom + (FOOT - side) / 2];
    box(x, y, side, side, 6, "#ffffff");
    c.fillStyle = "#161a2b";
    code.forEach((row, r) => {
      [...row].forEach((on, k) => {
        if (on === "1") c.fillRect(x + (k + 4) * px, y + (r + 4) * px, px, px);
      });
    });
    const say = { size: wide ? 19 : 22, color: ink.soft, align: "right" };
    text("扫码看", x - 16, bottom + FOOT / 2 - 6, say);
    text("最新数据", x - 16, bottom + FOOT / 2 + 26, say);
  }
  return { width: W, height: H, slots, texts };
}
