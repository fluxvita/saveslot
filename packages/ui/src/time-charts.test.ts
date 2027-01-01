// Charts over time as ECharts lays them out (12-artifacts/02-blocks «Dates are placed by their real
// distance»): drawn to SVG in Node from the option the component gives, and measured.

import type { Block } from "@fluxvita/saveslot-artifact";
import { BarChart, LineChart, ScatterChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkAreaComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { describe, expect, it } from "vitest";
import { cartesianOption, plotted, tooFewPoints } from "./blocks/cartesian-option.ts";
import type { QueryRow } from "./blocks/outcome.ts";
import type { ShownColumn } from "./i18n.ts";

echarts.use([
  BarChart,
  LineChart,
  ScatterChart,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  SVGRenderer,
]);

type ChartBlock = Extract<Block, { type: "chart" }>;
type Pointed = { value: [number, number | null] | number | null };

function draw(
  kind: ChartBlock["kind"],
  rows: readonly QueryRow[],
  o: {
    readonly type?: "date" | "zoned_datetime" | "text";
    readonly block?: Partial<ChartBlock>;
    readonly even?: boolean;
    readonly snug?: boolean;
    readonly width?: number;
    readonly locale?: "en" | "zh-CN";
  } = {},
) {
  const block = {
    type: "chart",
    id: "c",
    query: "q",
    kind,
    x: "d",
    y: ["v"],
    ...o.block,
  } as ChartBlock;
  const colMap = new Map<string, ShownColumn>([
    ["d", { name: "d", type: o.type ?? "date", timeZone: "Asia/Shanghai" }],
    ["v", { name: "v", type: "decimal" }],
  ]);
  const width = o.width ?? 600;
  const plot = plotted(block, rows, colMap);
  const option = cartesianOption({
    block,
    plot,
    colMap,
    mode: "light",
    locale: o.locale ?? "en",
    width,
    narrow: false,
    even: o.even ?? false,
    snug: o.snug ?? false,
  });
  const chart = echarts.init(null, undefined, { renderer: "svg", ssr: true, width, height: 240 });
  chart.setOption(option);
  const svg = chart.renderToSVGString();
  const x = (at: string) => Number(chart.convertToPixel({ xAxisIndex: 0 }, Date.parse(at)));
  const texts = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1] ?? "");
  const series = option["series"] as { name: string; data: (Pointed | Pointed["value"])[] }[];
  const tip = (dataIndex: number[]) =>
    (option["tooltip"] as { formatter: (p: unknown) => string }).formatter(
      dataIndex.map((i) => ({ seriesName: "v", dataIndex: i })),
    );
  /** The bars of a row, as laid out: their left ends and widths. */
  const bars = (row: number) =>
    (option["series"] as unknown[]).map((_, i) =>
      (
        chart as unknown as {
          getModel(): {
            getSeriesByIndex(i: number): {
              getData(): { getItemLayout(row: number): { x: number; width: number } };
            };
          };
        }
      )
        .getModel()
        .getSeriesByIndex(i)
        .getData()
        .getItemLayout(row),
    );
  return { bars, plot, option, svg, x, texts, series, tip };
}
const rows = (...given: [string | null, number | null, boolean?][]) =>
  given.map(([d, v, h]) => ({ d, v, h: h ?? false }));
const days = (n: number, from = "2026-09-01") =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10),
  );

describe("a chart over dates", () => {
  it.each(["line", "area", "scatter", "bar", "stacked_bar"] as const)(
    "%s: a missing day takes the room of a day",
    (kind) => {
      const { x } = draw(kind, rows(["2026-12-01", 1], ["2026-12-02", 2], ["2026-12-05", 3]));
      const day = x("2026-12-02") - x("2026-12-01");
      expect(day).toBeGreaterThan(20);
      expect(x("2026-12-05") - x("2026-12-02")).toBeCloseTo(3 * day, 3);
    },
  );

  describe("of which each is the first of a month (12-artifacts/02-blocks «Months»)", () => {
    const [nov, dec, jan] = [
      ["2025-11-01", 1],
      ["2025-12-01", 2],
      ["2026-01-01", 3],
    ] as const;
    const feb = ["2026-02-01", 4] as const;

    it.each(["line", "area", "scatter", "bar", "stacked_bar"] as const)(
      "%s: the axis names the months, with the year where it crosses years",
      (kind) => {
        const named = (locale: "en" | "zh-CN", ...given: (readonly [string, number])[]) =>
          draw(kind, rows(...given.map(([d, v]): [string, number] => [d, v])), { locale }).texts;
        expect(named("en", jan, feb)).toEqual(expect.arrayContaining(["Jan", "Feb"]));
        expect(named("zh-CN", jan, feb)).toEqual(expect.arrayContaining(["1月", "2月"]));
        expect(named("en", nov, dec, jan)).toEqual(
          expect.arrayContaining(["Nov 2025", "Dec 2025", "Jan 2026"]),
        );
        expect(named("zh-CN", nov, dec, jan)).toEqual(
          expect.arrayContaining(["2025年11月", "2025年12月", "2026年1月"]),
        );
      },
    );

    it("evenly spaced bars are named the same, and hover gives the date", () => {
      const { texts, tip } = draw("bar", rows(["2026-02-01", 4], ["2026-01-01", 3]), {
        even: true,
      });
      expect(texts).toEqual(expect.arrayContaining(["Jan", "Feb"]));
      expect(tip([0])).toBe("Jan 1\nv: 3");
    });

    it("a single date, one within a month, and instants are written as days", () => {
      expect(draw("bar", rows(["2026-01-01", 3])).texts).toContain("01-01");
      expect(draw("bar", rows(["2026-01-01", 3], ["2026-01-01", 4])).texts).toContain("01-01");
      const mixed = rows(["2026-01-01", 3], ["2026-02-01", 4], ["2026-03-02", 5]);
      expect(draw("line", mixed).texts).toEqual(
        expect.arrayContaining(["01-01", "02-01", "03-02"]),
      );
      const instants = rows(["2026-01-01T00:00:00+08:00", 3], ["2026-02-01T00:00:00+08:00", 4]);
      const { texts } = draw("line", instants, { type: "zoned_datetime" });
      expect(texts).not.toContain("Jan");
      expect(texts).not.toContain("Feb");
    });
  });

  it("is drawn from the earliest date on; hover, highlight and band stay with their rows", () => {
    const { series, tip, plot } = draw(
      "line",
      [
        { d: "2026-12-09", v: 9, h: false, lo: 5 },
        { d: null, v: 100, h: true, lo: 6 },
        { d: "2026-12-01", v: 1, h: true, lo: 7 },
      ],
      { block: { highlight_column: "h", band: { from_column: "lo" } } },
    );
    const [first, last] = ["2026-12-01", "2026-12-09"].map((d) => Date.parse(d));
    expect(plot.time?.undated).toBe(1);
    expect(series.find((s) => s.name === "v")?.data).toEqual([
      expect.objectContaining({ value: [first, 1], symbolSize: 8 }),
      [last, 9],
    ]);
    expect(series.find((s) => s.name === "__ss_band_from__")?.data).toEqual([
      [first, 7],
      [last, 5],
    ]);
    expect(tip([0])).toBe("Dec 1\nv: 1");
  });

  it("bars side by side near the limit take no more than the smallest gap, each at least 2 pixels", () => {
    const data = [-120, -1, 0].map((n) => ({
      d: new Date(Date.parse("2026-12-11") + n * 86_400_000).toISOString().slice(0, 10),
      v: 1,
      w: 2,
    }));
    const { bars, x } = draw("bar", data, { block: { y: ["v", "w"] }, snug: true });
    const day = x("2026-12-11") - x("2026-12-10");
    expect(day).toBeGreaterThan(4);
    expect(day).toBeLessThan(5);
    const [a, b] = bars(2);
    if (a === undefined || b === undefined) throw new Error("no bars");
    expect(Math.min(a.width, b.width)).toBeGreaterThanOrEqual(2);
    expect(b.x + b.width - a.x).toBeLessThanOrEqual(day + 0.01);
  });

  it("the name of a band is not in the chart, where it could cover a value", () => {
    const data = rows(["2026-12-01", 1], ["2026-12-09", 9]).map((r) => ({ ...r, lo: r.v }));
    for (const band of [
      { from_value: "2", to_value: "5", label: "Budget" },
      { from_column: "lo", label: "Budget" },
      { from_column: "lo", to_column: "v", label: "Budget" },
    ])
      for (const kind of ["line", "bar", "scatter"] as const)
        for (const type of ["date", "text"] as const)
          expect(draw(kind, data, { type, block: { band } }).svg).not.toContain("Budget");
  });

  it("evenly spaced bars are in the order of time too", () => {
    const { option, texts } = draw("bar", rows(["2026-12-09", 9], ["2026-12-01", 1]), {
      even: true,
    });
    expect((option["xAxis"] as { data: string[] }).data).toEqual(["12-01", "12-09"]);
    expect(texts).toContain("12-01");
  });

  it("the hover text has every row of a date that several share", () => {
    const { tip } = draw("line", rows(["2026-12-01", 1], ["2026-12-01", 2], ["2026-12-03", 3]));
    expect(tip([0, 1])).toBe("Dec 1\nv: 1\nv: 2");
  });

  it("has ticks at dates with data only, fewer where there is no room", () => {
    const seven = rows(
      ...["01", "02", "03", "06", "07", "08", "09"].map(
        (d) => [`2026-12-${d}`, 1] as [string, number],
      ),
    );
    const labels = (width: number) =>
      draw("bar", seven, { width }).texts.filter((t) => t.startsWith("12-"));
    expect(labels(600)).toEqual(["12-01", "12-02", "12-03", "12-06", "12-07", "12-08", "12-09"]);
    expect(labels(330)).toEqual(["12-01", "12-03", "12-06", "12-08"]);
  });

  it("a point with no value breaks the line, a day without a row does not", () => {
    const { series } = draw(
      "line",
      rows(["2026-12-01", 1], ["2026-12-04", null], ["2026-12-09", 3]),
    );
    expect(series[0]).toMatchObject({ connectNulls: false });
    expect(series[0]?.data[1]).toEqual([Date.parse("2026-12-04"), null]);
  });

  it("over 60 rows, only the points highlighted and those no line reaches are drawn", () => {
    const data = days(70).map((d, i) => ({ d, v: i === 68 ? null : i, h: i === 30 }));
    const long = draw("line", data, { block: { highlight_column: "h" } });
    const points = long.series.find((s) => s.name === "__ss_points_0__")?.data as Pointed[];
    expect(points.map((p) => (Array.isArray(p) ? p[1] : (p.value as number[])[1]))).toEqual([
      30, 69,
    ]);
    expect(long.tip([30])).toBe("Oct 1\nv: 30");
    const short = draw("line", data.slice(0, 60), { block: { highlight_column: "h" } });
    expect(short.series.map((s) => s.name)).toEqual(["v"]);
    expect(short.series[0]).toMatchObject({ showSymbol: true });
  });
});

describe("a chart over instants", () => {
  const instants = rows(
    ["2026-12-01T03:20:00Z", 1],
    ["2026-12-02T05:20:00Z", 2],
    ["2026-12-04T05:20:00Z", 3],
  );
  it.each(["line", "scatter"] as const)("%s: ticks at midnights of the slot", (kind) => {
    const { texts, x } = draw(kind, instants, { type: "zoned_datetime" });
    expect(texts).toEqual(expect.arrayContaining(["Dec 2", "Dec 3", "Dec 4"]));
    expect(x("2026-12-04T05:20:00Z") - x("2026-12-02T05:20:00Z")).toBeCloseTo(
      (48 / 26) * (x("2026-12-02T05:20:00Z") - x("2026-12-01T03:20:00Z")),
      3,
    );
  });
});

it("a chart over text is as it was: a step for each row, in the order given", () => {
  const { option, series, plot } = draw("line", rows(["b", 2], ["a", 1]), { type: "text" });
  expect(plot.time).toBeUndefined();
  expect(option["xAxis"]).toMatchObject({ type: "category", data: ["b", "a"] });
  expect(series[0]?.data).toEqual([2, 1]);
});

it("a line needs two points with a value in one series; bars and points do not", () => {
  const block = (kind: string, more: object = {}) =>
    ({ type: "chart", id: "c", query: "q", kind, x: "d", y: ["v", "w"], ...more }) as never;
  const col = new Map([["d", { name: "d", type: "date" }]]) as never;
  const few = (kind: string, data: readonly object[]) =>
    tooFewPoints(block(kind), plotted(block(kind), data as never, col));
  const one = [
    { d: "2026-12-02", v: "1", w: null },
    { d: "2026-12-01", v: null, w: "2" },
    { d: "2026-12-03", v: null, w: null },
    { d: null, v: "3", w: "4" },
  ];
  // In order of time; the row without a value and the one without a date are not among them.
  expect(few("line", one)).toEqual([0, 1]);
  expect(few("area", one)).toEqual([0, 1]);
  for (const kind of ["bar", "stacked_bar", "scatter"]) expect(few(kind, one)).toBeUndefined();
  expect(few("line", [...one, { d: "2026-12-04", v: "0", w: null }])).toBeUndefined();
  expect(few("line", [{ d: "2026-12-01", v: null, w: null }])).toEqual([]);
});
