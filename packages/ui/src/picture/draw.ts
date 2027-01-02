// A picture of an Artifact to share (12-artifacts/06-sharing «A picture to share»), drawn on a canvas in the
// browser: what the preview shows is what is saved. A composition of its own, not the page as it looks.

import { encode } from "uqr";
import { normalizeYSpec } from "../blocks/cartesian-option.ts";
import { otherColor, paletteColor, type ThemeMode, toFiniteNumber } from "../blocks/chart-theme.ts";
import {
  formatValue,
  formatValueParts,
  getStrings,
  labelText,
  type ViewerLocale,
} from "../i18n.ts";
import { chartImage, NAMED } from "./chart-image.ts";
import type { Layout, PictureChart, PictureNumber } from "./content.ts";

export type Shape = "portrait" | "landscape";
/** In a chat both are shown about as wide, so the texts of the wide one are the larger for it. */
export const SIZES: Record<Shape, readonly [number, number]> = {
  portrait: [1080, 1440],
  landscape: [1600, 1000],
};
/** The strip at the foot. An address with a token makes 37 modules a side; under 4 pixels for each, a code was not read from a picture made smaller. */
const FOOT = 208;
const FONT =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Noto Sans SC", sans-serif';
/** How many rows of a ranked chart and parts of a ring there are at the most. */
const ROWS = 6;

const INKS: Record<
  ThemeMode,
  Record<"page" | "card" | "ink" | "soft" | "line" | "mark" | "before" | "most" | "wash", string>
> = {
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

export interface PictureInput {
  readonly layout: Layout;
  readonly shape: Shape;
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  readonly title: string;
  /** When the data is of, as text. */
  readonly asOf: string;
  /** Those chosen, in the order of their places. */
  readonly numbers: readonly PictureNumber[];
  readonly charts: readonly PictureChart[];
  /** The public link; absent for a page that is not public, which has no code. */
  readonly link?: string;
}
interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export interface Drawn {
  readonly width: number;
  readonly height: number;
  /** Where each part that can be changed is, in pixels of the picture. */
  readonly slots: readonly (Box & {
    readonly kind: "number" | "chart" | "compare";
    readonly index: number;
  })[];
  /** Every text drawn here, for the tests: none may cover another or leave the picture. */
  readonly texts: readonly (Box & { readonly text: string })[];
}
interface Style {
  readonly size: number;
  readonly weight?: number;
  readonly color?: string;
  readonly align?: "left" | "right" | "center";
  readonly max?: number;
}

/** Draws a picture and says where its parts are. A layout takes the first ones it has room for. */
export function drawPicture(canvas: HTMLCanvasElement, input: PictureInput): Drawn {
  const { layout, shape, theme, locale, title, asOf, numbers, charts, link } = input;
  const s = getStrings(locale);
  const [W, H] = SIZES[shape];
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d") as CanvasRenderingContext2D;
  const ink = INKS[theme];
  const wide = shape === "landscape";
  const P = wide ? 80 : 72;
  const bottom = H - FOOT;
  const slots: Drawn["slots"][number][] = [];
  const texts: Drawn["texts"][number][] = [];

  const font = (size: number, weight: number) => {
    c.font = `${weight} ${size}px ${FONT}`;
  };
  const cut = (of: string, max: number) => {
    if (c.measureText(of).width <= max) return of;
    const all = [...of];
    while (all.length > 1 && c.measureText(`${all.join("").trimEnd()}…`).width > max) all.pop();
    return `${all.join("").trimEnd()}…`;
  };
  /** `y` is the baseline. Gives the width. */
  const text = (of: string, x: number, y: number, style: Style) => {
    const { size, weight = 400, color = ink.ink, align = "left", max = W } = style;
    font(size, weight);
    const t = cut(of, max);
    const w = c.measureText(t).width;
    c.fillStyle = color;
    c.textAlign = align;
    c.fillText(t, x, y);
    const left = align === "left" ? x : align === "right" ? x - w : x - w / 2;
    texts.push({ text: t, x: left, y: y - size * 0.76, w, h: size * 0.8 });
    return w;
  };
  /** At most `lines` lines, broken between words or Chinese characters. Gives the last baseline. */
  const paragraph = (
    of: string,
    x: number,
    y: number,
    max: number,
    lines: number,
    style: Style,
  ) => {
    font(style.size, style.weight ?? 400);
    const parts = [...new Intl.Segmenter(locale, { granularity: "word" }).segment(of)].map(
      (p) => p.segment,
    );
    const rows = [""];
    for (const part of parts) {
      const row = rows[rows.length - 1] ?? "";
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
  const box = (
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    fill?: string,
    stroke?: string,
  ) => {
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
  const rule = (x0: number, x1: number, y: number) => {
    c.fillStyle = ink.line;
    c.fillRect(x0, y - 1, x1 - x0, 2);
  };
  const path = (points: readonly (readonly [number, number])[], color: string, width: number) => {
    c.beginPath();
    for (const [x, y] of points) c.lineTo(x, y);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineJoin = "round";
    c.lineCap = "round";
    c.stroke();
  };
  const dot = (x: number, y: number, around: string) => {
    c.beginPath();
    c.arc(x, y, 11, 0, Math.PI * 2);
    c.fillStyle = ink.most;
    c.fill();
    c.strokeStyle = around;
    c.lineWidth = 4;
    c.stroke();
  };

  /** The bars of a `hbar` chart, the largest first. What has no row is said by how many, not added up. */
  const ranked = (
    chart: PictureChart,
    x: number,
    y: number,
    w: number,
    h: number,
    size: number,
  ) => {
    const [column, meta] = columnOf(chart);
    const all = chart.rows
      .map((r) => ({
        name: labelText(r[chart.block.x], chart.colMap.get(chart.block.x), s.untitled, locale),
        raw: r[column] ?? null,
        value: toFiniteNumber(r[column]),
      }))
      .sort(
        (a, b) => (b.value ?? Number.NEGATIVE_INFINITY) - (a.value ?? Number.NEGATIVE_INFINITY),
      );
    const fits = Math.max(1, Math.min(ROWS, all.length, Math.floor(h / (size * 2.7))));
    const list = all.slice(0, fits);
    const more = all.length - list.length;
    const room = more > 0 ? h - size * 1.8 : h;
    const step = Math.min(room / list.length, size * 4.6);
    const most = Math.max(0, ...list.map((l) => l.value ?? 0));
    const from = y + (room - step * list.length) / 2;
    list.forEach((l, i) => {
      const at = from + i * step + (step - size * 1.9) / 2 + size * 0.8;
      const value = formatValue(l.raw, meta, { compact: false, locale });
      const taken = text(value, x + w, at, { size, align: "right" });
      text(l.name, x, at, { size, color: ink.soft, max: w - taken - size });
      const thick = size * 0.62;
      box(x, at + size * 0.4, w, thick, 4, ink.wash);
      if (l.value !== null && l.value > 0 && most > 0)
        box(
          x,
          at + size * 0.4,
          Math.max(6, (w * l.value) / most),
          thick,
          4,
          i === 0 ? ink.most : ink.mark,
        );
    });
    if (more > 0)
      text(s.pictureMore(more), x, y + h - size * 0.3, { size: size * 0.9, color: ink.soft });
  };
  /** A `donut`: the ring with the parts beside it or below it, each with its share. */
  const ring = (chart: PictureChart, x: number, y: number, w: number, h: number, size: number) => {
    const [column, meta] = columnOf(chart);
    const all = chart.rows
      .map((r) => ({
        name: labelText(r[chart.block.x], chart.colMap.get(chart.block.x), s.untitled, locale),
        value: toFiniteNumber(r[column]) ?? 0,
      }))
      .filter((p) => p.value > 0)
      .sort((a, b) => b.value - a.value);
    const row = size * 1.75;
    // The parts beside the ring, or below it in one or two columns: as leaves the ring larger.
    const columns = w > size * 26 ? 2 : 1;
    const below = Math.max(2, Math.min(ROWS, Math.floor((h * 0.5) / row) * columns - 1));
    const shown = (n: number) => Math.min(n, all.length) + (all.length > n ? 1 : 0);
    const under = Math.min(w * 0.8, h - Math.ceil(shown(below) / columns) * row - size * 1.5);
    const besides = w > h * 1.1 ? Math.min(h * 0.96, w * 0.44) : 0;
    const beside = besides * 1.15 >= under;
    const most = beside ? ROWS : below;
    const parts = all.slice(0, most).map((p, i) => ({ ...p, color: paletteColor(theme, i) }));
    const rest = all.slice(most);
    if (rest.length > 0)
      parts.push({
        name: s.otherN(rest.length),
        value: rest.reduce((n, p) => n + p.value, 0),
        color: otherColor(theme),
      });
    const total = parts.reduce((n, p) => n + p.value, 0);
    const across = beside ? besides : under;
    const lines = beside ? parts.length : Math.ceil(parts.length / columns);
    const r = across / 2;
    const [cx, cy] = beside ? [x + r, y + h / 2] : [x + w / 2, y + r];
    let from = -Math.PI / 2;
    const thick = r * 0.22;
    for (const p of parts) {
      const to = from + (p.value / total) * Math.PI * 2;
      const gap = parts.length > 1 ? 3 / r : 0;
      if (to - from > 2 * gap) {
        c.beginPath();
        c.arc(cx, cy, r - thick / 2, from + gap, to - gap);
        c.strokeStyle = p.color;
        c.lineWidth = thick;
        c.lineCap = "butt";
        c.stroke();
      }
      from = to;
    }
    const inside = formatValue(total, meta, { compact: false, locale });
    font(size * 1.5, 600);
    const fit = Math.min(1, (r * 1.35) / c.measureText(inside).width);
    text(inside, cx, cy + size * 0.35, { size: size * 1.5 * fit, weight: 600, align: "center" });
    if (r > size * 3.4)
      text(s.totalLabel, cx, cy + size * 1.6, {
        size: size * 0.86,
        color: ink.soft,
        align: "center",
      });
    const apart = size * 2.4;
    const aside = size * (wide ? 1.3 : 2);
    const lw = beside ? w - across - aside : (w - (columns - 1) * apart) / columns;
    const ly = beside ? y + (h - lines * row) / 2 + row * 0.7 : y + across + size * 1.5 + row * 0.5;
    parts.forEach((p, i) => {
      const lx = beside ? x + across + aside : x + Math.floor(i / lines) * (lw + apart);
      const at = ly + (i % lines) * row;
      box(lx, at - size * 0.62, size * 0.62, size * 0.62, 5, p.color);
      const share = `${Math.round((p.value / total) * 100)}%`;
      const taken = text(share, lx + lw, at, { size, align: "right" });
      text(p.name, lx + size * 1.1, at, { size, color: ink.soft, max: lw - taken - size * 1.8 });
    });
  };
  const columnOf = (chart: PictureChart) => {
    const y = chart.block.y[0];
    const column = y === undefined ? "" : normalizeYSpec(y).column;
    return [column, chart.colMap.get(column)] as const;
  };
  const chartIn = (
    chart: PictureChart,
    x: number,
    y: number,
    w: number,
    h: number,
    size: number,
  ) => {
    if (chart.block.kind === "hbar") return ranked(chart, x, y, w, h, size);
    if (chart.block.kind === "donut") return ring(chart, x, y, w, h, size);
    // The page's labels are 11 pixels high.
    const scale = size / 11;
    const { canvas: image, named } = chartImage(chart, {
      width: w,
      height: h,
      scale,
      mode: theme,
      locale,
      most: ink.most,
      measure: (of, at) => {
        font(at, 600);
        return c.measureText(of).width;
      },
    });
    c.drawImage(image, x, y, w, h);
    if (named !== undefined)
      text(named.text, x + named.x, y + named.y + NAMED * scale * 0.86, {
        size: NAMED * scale,
        weight: 600,
      });
  };

  /** A number as large as `size`, smaller where it would not fit. `y` is the baseline. */
  const large = (
    { value, unit }: { readonly value: string; readonly unit: string },
    x: number,
    y: number,
    max: number,
    size: number,
  ) => {
    const width = (at: number) => {
      font(at, 650);
      const w = c.measureText(value).width;
      font(at * 0.26, 500);
      return unit === "" ? w : w + at * 0.1 + c.measureText(unit).width;
    };
    const fit = Math.min(size, (size * max) / width(size));
    const w = text(value, x, y, { size: fit, weight: 650 });
    if (unit !== "")
      text(unit, x + w + fit * 0.1, y, { size: fit * 0.26, weight: 500, color: ink.soft });
    return width(fit);
  };
  const slot = (
    kind: "number" | "chart" | "compare",
    index: number,
    x: number,
    y: number,
    w: number,
    h: number,
  ) => {
    slots.push({ kind, index, x, y, w, h });
  };
  const heading = { size: wide ? 40 : 46, weight: 600 };

  c.fillStyle = ink.page;
  c.fillRect(0, 0, W, H);

  const [n, ch] = [numbers[0], charts[0]];
  /** Numbers side by side from the `first` on; what `i` is of the first of them is its place. */
  const row = (
    first: number,
    count: number,
    x: number,
    y: number,
    col: number,
    size: number,
    small: number,
  ) => {
    numbers.slice(first, first + count).forEach((n, i) => {
      const at = x + i * col;
      text(n.name, at, y, { size: small, color: ink.soft, max: col - (wide ? 24 : 40) });
      font(size, 650);
      const fit = Math.min(size, (size * (col - 40)) / c.measureText(n.value).width);
      text(n.value, at, y + size * 1.12, { size: fit, weight: 650 });
      if (n.unit !== "")
        text(n.unit, at, y + size * 1.12 + small * 1.5, {
          size: small - 2,
          color: ink.soft,
          max: col - 40,
        });
      slot("number", first + i, at - 14, y - small - 10, col - 6, size * 1.12 + small * 3 + 8);
    });
  };
  if (layout === "number" && n !== undefined) {
    const small = wide ? 28 : 30;
    const room = W - 2 * P;
    // A chart of the same name as the number does not say it again.
    const again = ch !== undefined && ch.name === n.name;
    const col = wide && ch !== undefined ? 430 : room;
    const y = paragraph(title, P, wide ? 106 : 118, col, wide && ch !== undefined ? 3 : 2, heading);
    const size = wide ? 138 : 168;
    text(n.name, P, y + 74, { size: small, color: ink.soft, max: col });
    const base = y + 74 + size * 0.87;
    const w = large(n, P, base, col, size);
    slot("number", 0, P - 20, y + 34, Math.max(w, 240) + 40, base + 30 - y - 34);
    if (ch === undefined) {
      const rest = Math.min(3, numbers.length - 1);
      if (wide) row(1, rest, P, base + 160, room / 3, 100, 30);
      else {
        // One below the other, over the height that is left.
        const step = Math.min(250, (bottom - 40 - base - 60) / Math.max(1, rest));
        for (let i = 0; i < rest; i++) {
          const n = numbers[1 + i] as PictureNumber;
          const top = base + 60 + i * step;
          rule(P, W - P, top);
          text(n.name, P, top + 62, { size: small, color: ink.soft, max: room });
          const w = large(n, P, top + 62 + 112, room, 116);
          slot("number", 1 + i, P - 20, top + 16, Math.max(w, 240) + 40, step - 24);
        }
      }
    } else if (wide) {
      const x = P + col + 70;
      const from = again ? 66 : 136;
      if (!again) text(ch.name, x, 106, { size: small, color: ink.soft, max: W - P - x });
      chartIn(ch, x, from, W - P - x, bottom - from - 52, 28);
      slot("chart", 0, x - 20, 56, W - P - x + 40, bottom - 56 - 36);
    } else {
      const from = base + (again ? 60 : 98);
      if (!again) text(ch.name, P, from, { size: small, color: ink.soft, max: room });
      chartIn(ch, P, from + 24, room, bottom - from - 24 - 48, 25);
      slot("chart", 0, P - 20, from - 44, room + 40, bottom - from + 44 - 30);
    }
  }

  const compared = charts[0]?.lastYear;
  if (layout === "compare" && ch !== undefined && compared !== undefined) {
    // One choice: the number is that of the lines, so that the two cannot disagree.
    const [, meta] = columnOf(ch);
    const show = (v: number) => formatValue(v, meta, { compact: false, locale });
    const { now, before, year, percent } = compared;
    const [is, was] = [now.at(-1)?.[1] ?? 0, before.at(-1)?.[1] ?? 0];
    const whole = formatValueParts(is, meta, locale);
    const size = wide ? 28 : 26;
    font(size * 1.1, 600);
    const side = Math.max(
      ...[`${year - 1}`, show(is), show(was)].map((t) => c.measureText(t).width),
    );
    const head = wide ? 640 : W - 2 * P;
    const y0 = paragraph(title, P, wide ? 102 : 118, head, wide ? 1 : 2, heading);
    // It is a sum, and no value there is at this moment: the words say of what.
    const said = s.pictureAddedUp(ch.name, compared.from, compared.to, compared.monthly);
    text(said, P, y0 + (wide ? 50 : 74), { size: wide ? 28 : 30, color: ink.soft, max: head });
    const base = y0 + (wide ? 160 : 204);
    const w = large({ value: whole.main, unit: whole.unit ?? "" }, P, base, head, wide ? 112 : 140);
    const d = is - was;
    text(
      s.pictureAgainst(
        year - 1,
        compared.monthly,
        d === 0 ? undefined : show(Math.abs(d)),
        d > 0,
        d === 0 ? undefined : percent,
      ),
      P,
      base + (wide ? 48 : 56),
      { size: wide ? 28 : 30, color: ink.soft, max: head },
    );
    const [left, right] = [P, W - P - side - 22];
    const [top, floor] = [base + (wide ? 96 : 130), bottom - size * 2.6];
    const all = [...now, ...before];
    const [start, end] = [Math.min(...all.map(([at]) => at)), Math.max(...all.map(([at]) => at))];
    const [low, high] = [
      Math.min(0, ...all.map(([, v]) => v)),
      Math.max(0, ...all.map(([, v]) => v)),
    ];
    const toX = (at: number) => left + ((right - left) * (at - start)) / Math.max(1, end - start);
    const toY = (v: number) => floor - ((floor - top) * (v - low)) / Math.max(1e-9, high - low);
    const steps = 10 ** Math.floor(Math.log10(Math.max(1e-9, high - low) / 3));
    const step = [1, 2, 4, 5, 10].map((k) => k * steps).find((k) => (high - low) / k <= 4) ?? high;
    for (let v = Math.ceil(low / step) * step; v <= high; v += step) {
      rule(left, right, toY(v));
      if (v !== 0) text(show(v), left, toY(v) - size * 0.4, { size: size * 0.86, color: ink.soft });
    }
    const pts = (a: typeof now) => a.map(([at, v]) => [toX(at), toY(v)] as const);
    const mine = pts(now);
    c.beginPath();
    for (const [x, y] of [
      ...mine,
      [mine.at(-1)?.[0] ?? right, toY(0)],
      [mine[0]?.[0] ?? left, toY(0)],
    ] as const)
      c.lineTo(x, y);
    c.fillStyle = ink.wash;
    c.fill();
    path(pts(before), ink.before, 4);
    path(mine, ink.mark, 6);
    dot(mine.at(-1)?.[0] ?? right, toY(is), ink.page);
    // The two names at the end, apart from each other also where the lines end close together.
    const apart = size * 2.9;
    let [a, b] = [toY(is), toY(was)];
    if (Math.abs(a - b) < apart) {
      const [mid, up] = [
        Math.min(Math.max((a + b) / 2, top + apart / 2), floor - apart / 2),
        a <= b ? 1 : -1,
      ];
      [a, b] = [mid - (up * apart) / 2, mid + (up * apart) / 2];
    }
    text(`${year}`, right + 22, a + size * 0.1, { size: size * 1.1, weight: 600 });
    text(show(is), right + 22, a + size * 1.35, { size, color: ink.soft });
    text(`${year - 1}`, right + 22, b + size * 0.1, { size: size * 1.1 });
    text(show(was), right + 22, b + size * 1.35, { size, color: ink.soft });
    const under = { size, color: ink.soft };
    text(s.pictureDay(compared.from, compared.monthly), left, bottom - size * 0.9, under);
    text(s.pictureDay(compared.to, compared.monthly), right, bottom - size * 0.9, {
      ...under,
      align: "right",
    });
    slot("compare", 0, P - 20, y0 + 16, Math.max(w, 420) + 40, base + (wide ? 66 : 78) - y0 - 16);
  }

  if (layout === "overview") {
    const small = wide ? 27 : 25;
    const card = (i: number, x: number, y: number, w: number, h: number) => {
      const ch = charts[i];
      if (ch === undefined) return;
      box(x, y, w, h, 14, ink.card, ink.line);
      text(ch.name, x + 34, y + 56, { size: small + 1, weight: 600, max: w - 110 });
      chartIn(ch, x + 34, y + 76, w - 68, h - 76 - 26, wide ? 28 : 23);
      slot("chart", i, x, y, w, h);
    };
    // A page can have charts and no number.
    const bare = numbers.length === 0;
    if (wide) {
      const col = 236;
      const x = W - P - 3 * col + 24;
      const y = paragraph(title, P, 98, bare ? W - 2 * P : x - P - 40, bare ? 1 : 3, heading);
      row(0, 3, x, 82, col, 58, small);
      const from = bare ? y + 44 : 236;
      const high = bottom - from - 44;
      const first = charts.length > 1 ? (bare ? (W - 2 * P - 28) / 2 : 820) : W - 2 * P;
      card(0, P, from, first, high);
      card(1, P + first + 28, from, W - 2 * P - first - 28, high);
    } else {
      const y = paragraph(title, P, 108, W - 2 * P, 2, heading);
      row(0, 3, P, y + 76, (W - 2 * P + 24) / 3, 66, small);
      const from = y + (bare ? 48 : 220);
      const high = bottom - from - 44;
      const first = charts.length > 1 ? Math.round((high - 28) * 0.54) : high;
      card(0, P, from, W - 2 * P, first);
      card(1, P, from + first + 28, W - 2 * P, high - first - 28);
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
  ] as const)
    box(P + x * m, my + y * m, w * m, h * m, 2 * m, fill);
  const tx = P + 23 * m + 20;
  text("SaveSlot", tx, bottom + FOOT / 2 - 6, { size: wide ? 34 : 30, weight: 600 });
  text(s.pictureAsOf(asOf), tx, bottom + FOOT / 2 + (wide ? 34 : 28), {
    size: wide ? 28 : 23,
    color: ink.soft,
  });
  if (link !== undefined) {
    const code = encode(link, { ecc: "M", border: 0 }).data;
    // Whole pixels for each module and a white border of 4: both are what a reader needs.
    const px = Math.floor((FOOT - 16) / (code.length + 8));
    const side = px * (code.length + 8);
    const [x, y] = [W - P - side, bottom + (FOOT - side) / 2];
    box(x, y, side, side, 6, "#ffffff");
    c.fillStyle = "#161a2b";
    code.forEach((row, r) => {
      row.forEach((on, k) => {
        if (on) c.fillRect(x + (k + 4) * px, y + (r + 4) * px, px, px);
      });
    });
    const say = { size: wide ? 28 : 22, color: ink.soft, align: "right" } as const;
    text(s.pictureScan[0], x - 16, bottom + FOOT / 2 - 6, say);
    text(s.pictureScan[1], x - 16, bottom + FOOT / 2 + (wide ? 32 : 26), say);
  }
  return { width: W, height: H, slots, texts };
}
