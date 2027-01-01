// Pictures of made-up pages, for the tests and to look at: `window.__draw` draws one.

import { chartImage, NAMED } from "../../src/picture/chart-image.ts";
import {
  firstLayout,
  type Layout,
  layoutsFor,
  type PictureChart,
  pictureContent,
} from "../../src/picture/content.ts";
import { drawPicture, type Shape } from "../../src/picture/draw.ts";

type Cell = string | number | null;
const two = (n: number) => String(n).padStart(2, "0");
/** Made-up numbers that are the same every time. */
const wave = (i: number, low: number, high: number) =>
  Math.round(low + (high - low) * (0.5 + 0.5 * Math.sin(i * 1.7) * Math.cos(i * 0.6)));
const months = (years: readonly number[], n = 12) =>
  years.flatMap((y) => Array.from({ length: n }, (_, m) => `${y}-${two(m + 1)}-01`));

export function pages(zh: boolean) {
  const t = (en: string, cn: string) => (zh ? cn : en);
  const ok = (columns: readonly (readonly [string, string, string?])[], rows: Cell[][]) => ({
    status: "ok",
    columns: columns.map(([name, type, unit]) => ({ name, type, ...(unit ? { unit } : {}) })),
    rows,
    truncated: false,
  });
  const queries = {
    now: ok(
      [
        ["spent", "quantity", "CNY"],
        ["runs", "integer", t("runs", "次")],
        ["km", "decimal", t("km", "公里")],
        ["weight", "decimal", "kg"],
      ],
      [["5323.00", 14, "96.4", "68.4"]],
    ),
    days: ok(
      [
        ["d", "date"],
        ["spent", "quantity", "CNY"],
      ],
      Array.from({ length: 14 }, (_, i) => [`2026-12-${two(i + 17)}`, wave(i, 40, 420)]),
    ),
    weight: ok(
      [
        ["d", "date"],
        ["kg", "decimal", "kg"],
      ],
      Array.from({ length: 20 }, (_, i) => [
        `2026-12-${two(i + 11)}`,
        (70.4 - i * 0.11 + Math.sin(i) * 0.3).toFixed(1),
      ]),
    ),
    kinds: ok(
      [
        ["d", "date"],
        ["food", "quantity", "CNY"],
        ["home", "quantity", "CNY"],
        ["travel", "quantity", "CNY"],
      ],
      months([2026], 6).map((d, i) => [
        d,
        wave(i, 900, 1800),
        wave(i + 3, 1500, 2400),
        wave(i + 7, 100, 1600),
      ]),
    ),
    where: ok(
      [
        ["name", "text"],
        ["v", "quantity", "CNY"],
      ],
      (
        [
          ["Rent", "房租", 2400],
          ["Groceries", "买菜", 1120],
          ["Eating out", "下馆子", 860],
          ["Trains", "火车票", 553],
          ["Books", "书", 210],
          ["Phone", "话费", 88],
          ["Gifts", "礼物", 60],
          ["Pharmacy", "药店", 32],
        ] as const
      ).map(([en, cn, v]) => [t(en, cn), v]),
    ),
    years: ok(
      [
        ["d", "date"],
        ["km", "decimal", t("km", "公里")],
      ],
      months([2025, 2026]).map((d, i) => [d, wave(i, 40, 110) + (i > 11 ? 12 : 0)]),
    ),
  };
  const y = (column: string, en: string, cn: string) => ({ column, label: t(en, cn) });
  const blocks = {
    now: {
      id: "now",
      type: "stats",
      query: "now",
      items: [
        y("spent", "Spent this month", "这个月花了"),
        y("runs", "Runs", "跑步"),
        y("km", "Distance", "跑了"),
        y("weight", "Weight", "体重"),
      ],
    },
    days: {
      id: "days",
      type: "chart",
      kind: "bar",
      title: t("Spent each day", "每天花了多少"),
      query: "days",
      x: "d",
      y: [y("spent", "Spent", "花费")],
    },
    weight: {
      id: "weight",
      type: "chart",
      kind: "line",
      title: t("Weight", "体重"),
      query: "weight",
      x: "d",
      y: [y("kg", "Weight", "体重")],
    },
    kinds: {
      id: "kinds",
      type: "chart",
      kind: "stacked_bar",
      title: t("Spending by kind", "每月各类花费"),
      query: "kinds",
      x: "d",
      y: [y("food", "Food", "吃饭"), y("home", "Home", "居家"), y("travel", "Travel", "出行")],
    },
    lines: {
      id: "lines",
      type: "chart",
      kind: "line",
      title: t("Three kinds, month by month", "三类花费逐月变化"),
      query: "kinds",
      x: "d",
      y: [y("food", "Food", "吃饭"), y("home", "Home", "居家"), y("travel", "Travel", "出行")],
    },
    where: {
      id: "where",
      type: "chart",
      kind: "hbar",
      title: t("Where it went", "花在哪里"),
      query: "where",
      x: "name",
      y: [y("v", "Spent", "花费")],
    },
    ring: {
      id: "ring",
      type: "chart",
      kind: "donut",
      title: t("Shares of the month", "各项占比"),
      query: "where",
      x: "name",
      y: [y("v", "Spent", "花费")],
    },
    years: {
      id: "years",
      type: "chart",
      kind: "bar",
      title: t("Distance run", "跑步距离"),
      query: "years",
      x: "d",
      y: [y("km", "Distance", "距离")],
    },
  };
  const long = t(
    "Everything we spent, ran and weighed in December, with the trip to the coast and the days at home around it",
    "十二月的全部开销、跑步和体重记录，连同去海边的那一趟，以及前后在家的那些日子",
  );
  return { queries, blocks, title: t("My December", "我的十二月"), long };
}

export interface Asked {
  readonly locale: "zh-CN" | "en";
  readonly theme: "light" | "dark";
  readonly shape: Shape;
  readonly layout?: Layout;
  /** The blocks of the page, by their IDs here. */
  readonly page: readonly string[];
  /** The numbers and charts chosen, by their IDs; the first of the page where absent. */
  readonly numbers?: readonly string[];
  readonly charts?: readonly string[];
  readonly long?: boolean;
  readonly open?: boolean;
}

function draw(asked: Asked) {
  const { queries, blocks, title, long } = pages(asked.locale === "zh-CN");
  const raw = asked.page.map((id) => blocks[id as keyof typeof blocks]);
  const evaluation = { queries, timezone: "UTC", at: "2026-12-30T21:40:00Z" } as never;
  const { numbers, charts } = pictureContent(raw, evaluation, asked.locale);
  const pick = <T extends { readonly id: string }>(all: readonly T[], ids?: readonly string[]) =>
    ids === undefined ? all : ids.map((id) => all.find((x) => x.id === id) as T);
  const offered = layoutsFor(numbers, charts);
  const layout = asked.layout ?? firstLayout(numbers, charts);
  if (layout === undefined) return { offered };
  const inOrder: readonly PictureChart[] =
    layout === "compare" ? charts.filter((c) => c.lastYear !== undefined) : charts;
  const canvas = document.createElement("canvas");
  const drawn = drawPicture(canvas, {
    layout,
    shape: asked.shape,
    theme: asked.theme,
    locale: asked.locale,
    title: asked.long ? long : title,
    asOf: asked.locale === "en" ? "Dec 30, 2026, 21:40" : "2026年12月30日 21:40",
    numbers: pick(numbers, asked.numbers),
    charts: pick(inOrder, asked.charts),
    ...(asked.open === false
      ? {}
      : { link: "https://saveslot.example/p/3kZr8Vw1qLx7TnB5yHs2Dg9M" }),
  });
  document.body.replaceChildren(canvas);
  return { ...drawn, offered, layout, png: canvas.toDataURL("image/png") };
}
/** The pixels of the picture drawn last, made smaller, for a reader of codes. */
function pixels(scale: number) {
  const from = document.querySelector("canvas") as HTMLCanvasElement;
  const to = document.createElement("canvas");
  [to.width, to.height] = [Math.round(from.width * scale), Math.round(from.height * scale)];
  const c = to.getContext("2d") as CanvasRenderingContext2D;
  c.drawImage(from, 0, 0, to.width, to.height);
  return {
    width: to.width,
    height: to.height,
    data: [...c.getImageData(0, 0, to.width, to.height).data],
  };
}

/** One line alone: where its last value would be written, and how much of the line is there and at its last point. */
function line(values: readonly number[], width: number, height: number) {
  const { queries, blocks } = pages(false);
  const rows = values.map((v, i) => [`2026-12-${two(i + 1)}`, v]);
  const evaluation = {
    queries: { weight: { ...queries.weight, rows } },
    timezone: "UTC",
    at: "2026-12-30T21:40:00Z",
  };
  const [chart] = pictureContent([blocks.weight], evaluation as never, "en").charts;
  const c = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
  const { canvas, named } = chartImage(chart as PictureChart, {
    width,
    height,
    scale: 2,
    mode: "light",
    locale: "en",
    most: "#d8951b",
    measure: (text, size) => {
      c.font = `600 ${size}px sans-serif`;
      return c.measureText(text).width;
    },
  });
  if (named === undefined) return {};
  const { data } = (canvas.getContext("2d") as CanvasRenderingContext2D).getImageData(
    0,
    0,
    canvas.width,
    canvas.height,
  );
  const dark = (x0: number, y0: number, w: number, h: number) => {
    let n = 0;
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(canvas.height, y0 + h); y++)
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(canvas.width, x0 + w); x++) {
        const k = (y * canvas.width + x) * 4;
        if (
          (data[k + 3] ?? 0) > 200 &&
          (data[k] ?? 255) + (data[k + 1] ?? 255) + (data[k + 2] ?? 255) < 200
        )
          n++;
      }
    return n;
  };
  const w = c.measureText(named.text).width * 2;
  const right = named.x + w <= canvas.width && named.x >= 0;
  return {
    text: named.text,
    inside: right,
    under: dark(named.x, named.y, w, NAMED * 2),
    all: dark(0, 0, canvas.width, canvas.height),
  };
}
Object.assign(window, { __draw: draw, __pixels: pixels, __line: line });
