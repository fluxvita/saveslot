import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import { routeTitle, viewerTitle } from "./viewer-title-format.ts";

it("names the page first and distinguishes the viewer in both languages", () => {
  expect(viewerTitle("zh-CN", "体重趋势")).toBe("体重趋势 · 查看器 · SaveSlot");
  expect(viewerTitle("en", "Weekly training")).toBe("Weekly training · Viewer · SaveSlot");
  expect(viewerTitle("en", " ")).toBe("Viewer · SaveSlot");
});
it("lets detail pages supply names and keeps unknown routes generic", () => {
  for (const kind of ["artifact", "slot", "table", "row", "pending_item"] as const)
    expect(routeTitle("en", kind)).toBeNull();
  expect(routeTitle("en", "not_found")).toBe(getStrings("en").notFoundTitle);
  expect(routeTitle("zh-CN", "artifacts")).toBe("我的页面");
});
