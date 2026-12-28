// The share hash (12-artifacts/06-sharing «3. The share hash»): what decides the data another
// account can get from a shared Artifact, taken together and hashed. A share keeps the hash and
// what it covered; an evaluation compares, and the owner is shown what changed before confirming
// it again.

import { createHash } from "node:crypto";
import type { ArtifactSpec, ParamDecl, QueryDecl } from "@fluxvita/saveslot-artifact";
import { sharedColumns } from "@fluxvita/saveslot-artifact";
import type { ShareChanges } from "@fluxvita/saveslot-contract";
import {
  analyzeSql,
  canonicalize,
  type OpsContext,
  ReadError,
  type TenantStore,
  type VisibleSlot,
  visibleSlots,
} from "@fluxvita/saveslot-kernel";

type CompiledTable = VisibleSlot["compiled"]["tables"][number];

/** The parts of a table's definition the hash covers, each compared and named on its own. */
interface TableParts {
  readonly kind: string;
  readonly fields: readonly unknown[];
  readonly time?: unknown;
  readonly key?: unknown;
  readonly rule?: { readonly sql: string; readonly version: number };
}

/** What a share hash covers. Kept with the share as canonical JSON; `v` is the hash's version. */
export interface ShareContent {
  readonly v: 1;
  readonly queries: Readonly<Record<string, QueryDecl>>;
  readonly params: Readonly<Record<string, ParamDecl>>;
  /** The columns bound by the blocks given, by query. */
  readonly columns: Readonly<Record<string, readonly string[]>>;
  /**
   * What each query's names resolve to, in the order they are first met: the same names given to
   * each other's tables change it.
   */
  readonly names: Readonly<
    Record<string, { readonly tables: readonly string[]; readonly fields: readonly string[] }>
  >;
  /** The tables read, those a derived one depends on included, by ID. */
  readonly tables: Readonly<Record<string, TableParts>>;
  readonly timezone: string;
}

/** A linked table a query reads: its name, and the derived table it is read through, if any. */
export interface LinkedUse {
  readonly name: string;
  readonly via?: string;
}

/** What is shared as it stands: at schema version `sv`, which a caller checks again when it is done. */
export interface Shared {
  readonly sv: number;
  readonly content: ShareContent;
  readonly hash: string;
  /** Not empty: it cannot be shared (06-sharing «2. What cannot be shared»). */
  readonly linked: readonly LinkedUse[];
}

/** The definition of `t` as far as its data goes: no description, alias, label or physical name. */
function partsOf(t: CompiledTable): TableParts {
  const fields = t.fields
    .map((f) => {
      const x = f as typeof f & Record<string, unknown>;
      const part = (k: string) => (x[k] !== undefined ? { [k]: x[k] } : {});
      return {
        id: f.id,
        name: f.name,
        type: f.type,
        ...part("unit"),
        ...part("precision"),
        ...part("values"),
        ...part("required"),
        ...part("ref"),
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    kind: t.kind,
    fields,
    ...(t.kind !== "derived" ? { time: t.time } : {}),
    ...(t.kind === "base" && t.entity_key !== undefined ? { key: t.entity_key } : {}),
    ...(t.kind === "derived" ? { rule: { sql: t.rule.sql, version: t.rule.version } } : {}),
  };
}

const canonical = (v: unknown): string => canonicalize(v as never);
const same = (a: unknown, b: unknown): boolean =>
  a === undefined || b === undefined ? a === b : canonical(a) === canonical(b);

export const shareHash = (c: ShareContent): string =>
  `${c.v}.${createHash("sha256").update(canonical(c), "utf8").digest("base64url")}`;

/** The content kept with a share, read back; undefined when it is not of a version known here. */
export function parseShareContent(text: string | null): ShareContent | undefined {
  if (text === null) return undefined;
  const v = JSON.parse(text) as { v?: unknown };
  return v.v === 1 ? (v as ShareContent) : undefined;
}
export const shareContentText = (c: ShareContent): string => canonical(c);

/**
 * What sharing `spec` gives, on `ctx`'s one visible slot as it is now. Undefined when it cannot be
 * told: the slot is not there, or a query does not bind.
 */
export async function sharedNow(
  store: Pick<TenantStore, "read">,
  ctx: OpsContext,
  spec: ArtifactSpec,
): Promise<Shared | undefined> {
  const slot = await store.read(async (tx) => (await visibleSlots(tx, ctx.visibility))[0]);
  if (slot === undefined) return undefined;
  const byId = new Map<string, CompiledTable>(slot.compiled.tables.map((t) => [t.id, t]));
  const names: Record<string, { tables: string[]; fields: string[] }> = {};
  const tables: Record<string, TableParts> = {};
  const linked = new Map<string, LinkedUse>();
  /** Takes in `id` and all it depends on; `via`: the derived table the query names. */
  const take = (id: string, via: string | undefined, seen: Set<string>): boolean => {
    if (seen.has(id)) return true;
    seen.add(id);
    const t = byId.get(id);
    if (t === undefined) return false;
    tables[id] = partsOf(t);
    if (t.kind === "linked")
      linked.set(`${id} ${via ?? ""}`, { name: t.name, ...(via !== undefined ? { via } : {}) });
    if (t.kind !== "derived") return true;
    // Its upstream is told by the fields it reads. A rule reading none (`count(*)` alone) does not
    // compile; were one there, what it reads could not be told.
    if (t.rule.depends_on.length === 0) return false;
    return t.rule.depends_on.every((d) => take(d.table, via ?? t.name, seen));
  };
  for (const [name, q] of Object.entries(spec.queries)) {
    let bound: Awaited<ReturnType<typeof analyzeSql>>;
    try {
      bound = await analyzeSql(store as TenantStore, ctx, {
        sql: q.sql,
        paramCount: q.args?.length ?? 0,
      });
    } catch (e) {
      if (e instanceof ReadError && e.code !== "internal") return undefined;
      throw e;
    }
    names[name] = {
      tables: bound.tables.map((t) => t.table),
      fields: bound.fields.map((f) => `${f.table}.${f.field}`),
    };
    // A set for each table named: one read both directly and through a derived table is told twice.
    for (const t of bound.tables) if (!take(t.table, undefined, new Set())) return undefined;
  }
  const content: ShareContent = {
    v: 1,
    queries: spec.queries,
    params: spec.params ?? {},
    columns: Object.fromEntries(sharedColumns(spec)),
    names,
    tables,
    timezone: slot.timezone,
  };
  return { sv: slot.sv, content, hash: shareHash(content), linked: [...linked.values()] };
}

/** `o[k]` when it is its own: a query or a parameter may have the name of a member every object has. */
const own = <V>(o: Readonly<Record<string, V>>, k: string): V | undefined =>
  Object.hasOwn(o, k) ? o[k] : undefined;

/** The keys of both, each once, those of `a` first. */
const keysOf = (a: object, b: object): string[] => [
  ...new Set([...Object.keys(a), ...Object.keys(b)]),
];

/**
 * What changed from `before` to `after`, for the owner to see what they confirm (06-sharing
 * «5. Listing and withdrawing»).
 * Never empty for two contents that differ. `nameOf`: a table's name now; none for one gone.
 */
export function shareChanges(
  before: ShareContent,
  after: ShareContent,
  nameOf: (table: string) => string | undefined,
): ShareChanges {
  const declared = <T extends object>(a: Readonly<Record<string, T>>, b: typeof a) =>
    keysOf(a, b)
      .map((name) => ({ name, was: own(a, name), now: own(b, name) }))
      .filter((x) => !same(x.was, x.now))
      .map(({ name, was, now }) => ({
        name,
        ...(was !== undefined ? { before: was as never } : {}),
        ...(now !== undefined ? { after: now as never } : {}),
      }));
  const columns = (a: ShareContent["columns"], b: ShareContent["columns"]) =>
    Object.entries(b).flatMap(([query, cs]) =>
      cs.filter((c) => !(own(a, query) ?? []).includes(c)).map((column) => ({ query, column })),
    );
  const changed = new Map<string, string[]>();
  for (const id of keysOf(before.tables, after.tables)) {
    const a = own(before.tables, id);
    const b = own(after.tables, id);
    if (a === undefined || b === undefined)
      changed.set(id, [a === undefined ? "added" : "removed"]);
    else {
      const parts = (["kind", "fields", "time", "key", "rule"] as const).filter(
        (k) => !same(a[k], b[k]),
      );
      if (parts.length > 0) changed.set(id, parts);
    }
  }
  // A query as it was whose names mean other tables now, though each table is as it was: names
  // given to each other's tables.
  for (const [q, was] of Object.entries(before.names)) {
    const now = own(after.names, q);
    if (now === undefined || !same(own(before.queries, q), own(after.queries, q)) || same(was, now))
      continue;
    for (const id of new Set([...was.tables, ...now.tables]))
      if (!changed.has(id)) changed.set(id, ["name"]);
  }
  return {
    queries: declared(before.queries, after.queries),
    params: declared(before.params, after.params),
    columns_added: columns(before.columns, after.columns),
    columns_removed: columns(after.columns, before.columns),
    tables: [...changed].map(([table, parts]) => {
      const name = nameOf(table);
      return {
        table: table as ShareChanges["tables"][number]["table"],
        ...(name !== undefined ? { name } : {}),
        changed: parts,
      };
    }),
    ...(before.timezone !== after.timezone ? { timezone: true as const } : {}),
  };
}
