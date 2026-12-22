import { getStrings, type ViewerLocale } from "./i18n.ts";
import type { ViewerRoute } from "./routes.ts";

export function viewerTitle(locale: ViewerLocale, name: string): string {
  return [name.trim(), locale === "zh-CN" ? "查看器" : "Viewer", "SaveSlot"]
    .filter(Boolean)
    .join(" · ");
}

// Detail pages own the title while mounted. Only their authorized response supplies a name.
export function routeTitle(locale: ViewerLocale, kind: ViewerRoute["kind"]): string | null {
  const s = getStrings(locale);
  return {
    slots: s.slotsHeading,
    slot: null,
    table: null,
    row: s.rowDetailHeading,
    pending_list: s.pendingHeading,
    pending_item: s.pendingHeading,
    artifacts: s.listHeading,
    artifact: null,
    reads: s.readsHeading,
    connections: s.connectionsHeading,
    not_found: s.notFoundTitle,
  }[kind];
}
