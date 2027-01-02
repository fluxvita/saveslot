// The marks of new data on a chart ECharts draws (12-artifacts/02-blocks «New data on an open page»), on the
// chart's own canvas: a ring that spreads once from a point, and a tint behind a bar.

import { MARK_MS, MOVE_MS } from "./arrival.ts";
import { type echarts, graphic } from "./echarts-setup.ts";

/** More than these at once say nothing of where to look. */
const MANY = 12;
type Shape = InstanceType<typeof graphic.Circle> | InstanceType<typeof graphic.Rect>;

export interface ChartPlace {
  /** On the horizontal axis: a number or a time, or the place among the categories. */
  readonly x: number;
  /** The values that are new or changed: a ring for each, or one tint behind all the bars there. */
  readonly ys: readonly number[];
}

/** Draws the marks, and gives what takes them away. */
export function markOnChart(
  host: HTMLElement,
  chart: echarts.ECharts,
  places: readonly ChartPlace[],
  bar: number | undefined,
  still: boolean,
): () => void {
  const many = bar === undefined ? places.flatMap((p) => p.ys).length : places.length;
  if (many === 0 || many > MANY) return () => {};
  const color = getComputedStyle(host).getPropertyValue("--ssui-arrival").trim();
  const zr = chart.getZr();
  const drawn: Shape[] = [];
  const pixel = (x: number, y: number) =>
    chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [x, y]) as unknown as [number, number];
  const add = <T extends Shape>(shape: T): T => {
    drawn.push(shape);
    zr.add(shape as never);
    return shape;
  };
  const [grid] = (chart.getOption() as { grid?: { top?: number }[] }).grid ?? [];
  const top = Number(grid?.top ?? 0) - 6;
  for (const { x, ys } of places) {
    if (bar !== undefined) {
      const [middle, floor] = pixel(x, 0);
      const tint = add(
        new graphic.Rect({
          shape: { x: middle - bar / 2, y: top, width: bar, height: floor - top, r: 3 },
          style: { fill: color, opacity: still ? 0.15 : 0.26 },
          silent: true,
          z: -1,
        }),
      );
      if (!still)
        tint.animate("style").when(500, { opacity: 0.26 }).when(2_600, { opacity: 0 }).start();
      continue;
    }
    for (const y of ys) {
      const [cx, cy] = pixel(x, y);
      const ring = add(
        new graphic.Circle({
          shape: { cx, cy, r: still ? 9 : 5 },
          style: { fill: "none", stroke: color, lineWidth: 2, opacity: still ? 0.9 : 0 },
          silent: true,
          z: 100,
        }),
      );
      if (still) continue;
      // Once the line is where it goes.
      ring
        .animate("style")
        .when(MOVE_MS, { opacity: 0 })
        .when(MOVE_MS + 30, { opacity: 1 })
        .when(MOVE_MS + 1_100, { opacity: 0 })
        .start();
      ring
        .animate("shape")
        .when(MOVE_MS, { r: 5 })
        .when(MOVE_MS + 1_100, { r: 22 })
        .start();
    }
  }
  const clear = () => {
    clearTimeout(timer);
    for (const shape of drawn.splice(0)) if (!chart.isDisposed()) zr.remove(shape as never);
  };
  const timer = setTimeout(clear, MARK_MS);
  return clear;
}
