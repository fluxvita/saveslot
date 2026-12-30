// Pure ID-only URL routing for the SaveSlot web viewer (#639).
// Permanent addresses contain IDs only so links stay valid after slot or table renames; display
// names never appear in paths. Any unrecognized or malformed path resolves to `not_found` so
// removed, frozen, unauthorized, and unknown routes share one unified "Not found" view.

export type ViewerRoute =
  | { readonly kind: "slots" }
  | { readonly kind: "slot"; readonly slotId: string }
  | { readonly kind: "table"; readonly slotId: string; readonly tableId: string }
  | {
      readonly kind: "row";
      readonly slotId: string;
      readonly tableId: string;
      readonly rowId: string;
    }
  | { readonly kind: "pending_list" }
  | { readonly kind: "pending_item"; readonly itemId: string }
  | { readonly kind: "artifacts" }
  | { readonly kind: "artifact"; readonly id: string }
  | { readonly kind: "shared_list" }
  /** The relay page; `share` from the earlier address `/shared/{share_id}`. */
  | { readonly kind: "shared_open"; readonly share?: string }
  | { readonly kind: "reads" }
  | { readonly kind: "connections" }
  | { readonly kind: "not_found" };

export type NavSection = "slots" | "pending" | "artifacts" | "reads" | "connections" | undefined;

function decodeSegment(raw: string): string | undefined {
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded === "" || decoded.includes("/")) return undefined;
    return decoded;
  } catch {
    return undefined;
  }
}

/** Parses a viewer `pathname` into a typed route. Unknown or malformed paths yield `not_found`. */
export function parseRoute(pathname: string): ViewerRoute {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  // What the viewer is for comes first: the Artifacts (05-browsing §8).
  if (normalized === "" || normalized === "/" || normalized === "/artifacts") {
    return { kind: "artifacts" };
  }
  if (normalized === "/pending") return { kind: "pending_list" };
  if (normalized === "/slots") return { kind: "slots" };
  if (normalized === "/shared") return { kind: "shared_list" };
  if (normalized === "/reads") return { kind: "reads" };
  if (normalized === "/connections") return { kind: "connections" };

  const segments = normalized.split("/").slice(1);
  if (segments[0] === "slots") {
    if (segments.length === 2) {
      const slotId = decodeSegment(segments[1] ?? "");
      return slotId === undefined ? { kind: "not_found" } : { kind: "slot", slotId };
    }
    if (segments.length === 4 && segments[2] === "tables") {
      const slotId = decodeSegment(segments[1] ?? "");
      const tableId = decodeSegment(segments[3] ?? "");
      if (slotId === undefined || tableId === undefined) return { kind: "not_found" };
      return { kind: "table", slotId, tableId };
    }
    if (segments.length === 6 && segments[2] === "tables" && segments[4] === "rows") {
      const slotId = decodeSegment(segments[1] ?? "");
      const tableId = decodeSegment(segments[3] ?? "");
      const rowId = decodeSegment(segments[5] ?? "");
      if (slotId === undefined || tableId === undefined || rowId === undefined) {
        return { kind: "not_found" };
      }
      return { kind: "row", slotId, tableId, rowId };
    }
    return { kind: "not_found" };
  }

  if (segments[0] === "pending" && segments.length === 2) {
    const itemId = decodeSegment(segments[1] ?? "");
    return itemId === undefined ? { kind: "not_found" } : { kind: "pending_item", itemId };
  }

  if (segments[0] === "artifacts" && segments.length === 2) {
    const id = decodeSegment(segments[1] ?? "");
    return id === undefined ? { kind: "not_found" } : { kind: "artifact", id };
  }

  if (segments[0] === "shared" && segments.length === 2) {
    if (segments[1] === "open") return { kind: "shared_open" };
    const share = decodeSegment(segments[1] ?? "");
    return share === undefined ? { kind: "not_found" } : { kind: "shared_open", share };
  }

  return { kind: "not_found" };
}

/** Maps a parsed route to its active top-level navigation section, if any. */
export function routeSection(route: ViewerRoute): NavSection {
  switch (route.kind) {
    case "slots":
    case "slot":
    case "table":
    case "row":
      return "slots";
    case "pending_list":
    case "pending_item":
      return "pending";
    case "artifacts":
    case "artifact":
    case "shared_list":
    case "shared_open":
      return "artifacts";
    case "reads":
      return "reads";
    case "connections":
      return "connections";
    case "not_found":
      return undefined;
  }
}

export const slotsPath = (): string => "/slots";
export const slotPath = (slotId: string): string => `/slots/${encodeURIComponent(slotId)}`;
export const tablePath = (slotId: string, tableId: string): string =>
  `/slots/${encodeURIComponent(slotId)}/tables/${encodeURIComponent(tableId)}`;
export const rowPath = (slotId: string, tableId: string, rowId: string): string =>
  `/slots/${encodeURIComponent(slotId)}/tables/${encodeURIComponent(tableId)}/rows/${encodeURIComponent(rowId)}`;
export const pendingListPath = (): string => "/pending";
export const pendingItemPath = (itemId: string): string => `/pending/${encodeURIComponent(itemId)}`;
export const artifactsPath = (): string => "/";
export const artifactPath = (artifactId: string): string =>
  `/artifacts/${encodeURIComponent(artifactId)}`;
export const sharedListPath = (): string => "/shared";
export const readsPath = (): string => "/reads";
export const connectionsPath = (): string => "/connections";

/** Whether a pathname should be appended to `saveslot open <path>` in local mode hints. */
export function isDeepViewerPath(pathname: string): boolean {
  const route = parseRoute(pathname);
  return (
    route.kind === "slot" ||
    route.kind === "table" ||
    route.kind === "row" ||
    route.kind === "pending_item" ||
    route.kind === "artifact"
  );
}
