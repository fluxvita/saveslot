// The Artifacts a slot's removal, a schema draft or a privacy deletion affects
// (`affected_artifacts`, 12-artifacts/04-lifecycle §3, §4, §5): worked out by the service from
// application-layer storage, after the kernel's operation, so that the kernel depends on no outer
// layer (02-architecture §11). What the kernel did stands whatever happens here: the lists only
// inform, so whatever keeps one from being read (the storage that cannot be used, its format not
// this version's or not opened; or a read that fails, the connection lost included) leaves it out
// of the answer, logged, and never fails the call (04-lifecycle §4). A deletion committed is not
// answered as if nothing was.

import {
  analyzeSql,
  draftNameChanges,
  type OpsContext,
  ReadError,
  type SqlNames,
} from "@fluxvita/saveslot-kernel";
import { APP_SCHEMA, AppStorageUnavailable, withAppStorage } from "../app-storage.ts";
import type { ServedTenant } from "../callers.ts";
import { inRange, liveSourceMap, narrowed } from "./reads.ts";
import type { ArtifactSetting } from "./setting.ts";
import { artifactsOfSlot, EXTRA, markSourceRemoved, REFERENCES_SLOT, titleOf } from "./storage.ts";

type SlotId = `sl_${string}`;

/** One entry of `affected_artifacts` (04-contract-types §8.6, §5.3). */
export interface AffectedArtifact {
  readonly id: string;
  readonly title: string;
}

type Warn = (event: string, fields: Readonly<Record<string, string>>) => void;

/** Why the tenant's Artifacts cannot be listed here; undefined when they can. */
function unusable(t: ServedTenant): string | undefined {
  const s = t.artifacts;
  if (s === undefined) return "starting";
  return s.unavailable;
}

type Listing = "deletion_preview" | "delete" | "slots.remove" | "schema_draft";

/**
 * `read`'s list, or none, logged (`affected_artifacts_unlisted`, 02-architecture §9): the storage
 * cannot be used (`reason` why), or the read failed (`failed`, with the error's code or name).
 */
async function listed(
  t: ServedTenant,
  operation: Listing,
  warn: Warn,
  read: (s: ArtifactSetting) => Promise<readonly AffectedArtifact[]>,
): Promise<readonly AffectedArtifact[]> {
  const why = unusable(t);
  const s = t.artifacts;
  if (why !== undefined || s === undefined) {
    warn("affected_artifacts_unlisted", { operation, reason: why ?? "starting" });
    return [];
  }
  try {
    return await read(s);
  } catch (e) {
    if (e instanceof AppStorageUnavailable) {
      warn("affected_artifacts_unlisted", { operation, reason: e.reason });
    } else {
      const x = e as { code?: unknown; name?: unknown } | null;
      const code = typeof x?.code === "string" ? x.code : String(x?.name ?? "error");
      warn("affected_artifacts_unlisted", { operation, reason: "failed", code });
    }
    return [];
  }
}

/** Check the distinct sources once, keeping single-source removal receipts visible. */
async function visiblePages<T extends { sources: readonly string[] }>(
  t: ServedTenant,
  ctx: OpsContext,
  items: readonly T[],
): Promise<readonly T[]> {
  const allowed = items.filter((item) => item.sources.every((id) => inRange(ctx, id)));
  const sources = allowed.flatMap((item) => (item.sources.length > 1 ? item.sources : []));
  if (!sources.length) return allowed;
  const live = await t.store.read((tx) => liveSourceMap(tx, sources));
  return allowed.filter(
    (item) => item.sources.length === 1 || item.sources.every((id) => live.has(id)),
  );
}

async function visibleReceipts(
  t: ServedTenant,
  ctx: OpsContext | undefined,
  items: readonly (AffectedArtifact & { sources: readonly string[] })[],
): Promise<AffectedArtifact[]> {
  const visible = !ctx || ctx.actor.startsWith("u_") ? items : await visiblePages(t, ctx, items);
  return visible.map(({ id, title }) => ({ id, title }));
}

/**
 * The Artifacts that reference the slot of a privacy deletion (12-artifacts/04-lifecycle §4), for
 * its preview and its receipt: their Specs are not in the cascade, and old revisions keep the
 * original text. Read only; at the receipt, read after the confirmation commits, and again when it
 * is sent again.
 */
export function deletionArtifacts(
  t: ServedTenant,
  slot: string,
  operation: "deletion_preview" | "delete",
  warn: Warn,
  ctx?: OpsContext,
): Promise<readonly AffectedArtifact[]> {
  return listed(t, operation, warn, async (s) =>
    visibleReceipts(
      t,
      ctx,
      await t.store.read((tx) => withAppStorage(tx, s.role, (a) => artifactsOfSlot(a, slot))),
    ),
  );
}

/**
 * The Artifacts that reference the removed slot `slot` (12-artifacts/04-lifecycle §3), their health
 * made `source_removed`. Run after `slots.remove` commits, and again on a removal sent again.
 */
export function slotRemovedArtifacts(
  t: ServedTenant,
  slot: string,
  warn: Warn,
  ctx?: OpsContext,
): Promise<readonly AffectedArtifact[]> {
  // The health left unmarked when this fails: an Artifact whose slot is gone is read as
  // `source_removed` all the same (./reads.ts).
  return listed(t, "slots.remove", warn, async (s) =>
    visibleReceipts(
      t,
      ctx,
      await t.store.write((tx) => withAppStorage(tx, s.role, (a) => markSourceRemoved(a, slot))),
    ),
  );
}

/**
 * The Artifacts that reference the slot `slot` a whole slot's deletion confirmed, their health
 * made `source_removed`: answered as for a removed slot from the confirmation on (04-lifecycle §2,
 * §3). Run after the confirmation commits; a cancellation later leaves the health stored as it is.
 */
export function slotDeletedArtifacts(
  t: ServedTenant,
  slot: string,
  warn: Warn,
  ctx?: OpsContext,
): Promise<readonly AffectedArtifact[]> {
  return listed(t, "delete", warn, async (s) =>
    visibleReceipts(
      t,
      ctx,
      await t.store.write((tx) => withAppStorage(tx, s.role, (a) => markSourceRemoved(a, slot))),
    ),
  );
}

/** The changes of a schema draft that can break a query written by name (04-lifecycle §5). */
const NAME_CHANGES = new Set([
  "drop_table",
  "rename_table",
  "drop_field",
  "rename_field",
  "rename_slot",
]);

/** An Artifact's current revision: its ID, title and queries, read from its stored Spec as text. */
interface Referencing {
  readonly sources: SlotId[];
  readonly id: string;
  readonly title: string;
  readonly queries: readonly { readonly sql: string; readonly paramCount: number }[];
}

/** The queries of a stored Spec, as written; none when it cannot be read (a form this process does not know). */
function queriesOf(spec: string): Referencing["queries"] {
  try {
    const q = (JSON.parse(spec) as { queries?: unknown }).queries;
    if (q === null || typeof q !== "object") return [];
    return Object.values(q as Record<string, unknown>).flatMap((x) => {
      const d = x as { sql?: unknown; args?: unknown } | null;
      return typeof d?.sql === "string"
        ? [{ sql: d.sql, paramCount: Array.isArray(d.args) ? d.args.length : 0 }]
        : [];
    });
  } catch {
    return [];
  }
}

/**
 * The Artifacts a schema draft affects (12-artifacts/04-lifecycle §5), for its receipt: when the
 * draft drops or renames a table or a field, those whose queries in the current revision refer to
 * one of them; when it renames the slot, those whose queries name a table by the slot's name. Each
 * query is bound at the draft's base version (`analyzeSql` `at`), so the answer is the same whether
 * the draft was applied or awaits confirmation, and when it is sent again; a query that does not
 * bind there (broken already) is not counted. Read after the draft's operation commits.
 */
export async function draftAffectedArtifacts(
  t: ServedTenant,
  ctx: OpsContext,
  receipt: {
    readonly draft: string;
    readonly changes: readonly { readonly change: string }[];
  },
  warn: Warn,
): Promise<readonly AffectedArtifact[]> {
  if (!receipt.changes.some((c) => NAME_CHANGES.has(c.change))) return [];
  return listed(t, "schema_draft", warn, async (s) => {
    const changed = await draftNameChanges(t.store, receipt.draft as never);
    if (changed === undefined) return [];
    const referencing: Referencing[] = await t.store.read((tx) =>
      withAppStorage(tx, s.role, async (a) => {
        const r = await a.query<{ id: string; spec: string; slot_id: SlotId; extras: SlotId[] }>(
          `SELECT a.id, a.slot_id, ${EXTRA} AS extras,r.spec FROM ${APP_SCHEMA}.artifacts a
               JOIN ${APP_SCHEMA}.artifact_revisions r ON r.artifact_id = a.id AND r.rev = a.rev
              WHERE ${REFERENCES_SLOT} ORDER BY a.id`,
          [changed.slot],
        );
        return r.rows.map((x) => ({
          id: x.id,
          sources: [x.slot_id, ...x.extras],
          title: titleOf(x.spec),
          queries: queriesOf(x.spec),
        }));
      }),
    );
    const slot = changed.slot as SlotId;
    const tables = new Set<string>(changed.tables);
    const fields = new Set(changed.fields.map((f) => `${f.table}\u0000${f.field}`));
    const hits = (n: SqlNames): boolean =>
      n.tables.some((x) => x.slot === slot && tables.has(x.table)) ||
      n.fields.some((x) => x.slot === slot && fields.has(`${x.table}\u0000${x.field}`)) ||
      (changed.slotRenamed && n.qualifiedSlots.includes(slot));
    const out: AffectedArtifact[] = [];
    for (const x of await visiblePages(t, ctx, referencing)) {
      const within: OpsContext = {
        ...ctx,
        visibility: narrowed(ctx, x.sources),
      };
      for (const q of x.queries) {
        let names: SqlNames;
        try {
          names = await analyzeSql(t.store, within, {
            sql: q.sql,
            paramCount: q.paramCount,
            at: { slot, sv: changed.baseVersion },
          });
        } catch (e) {
          // Refused at the base version: broken before this draft, not by it.
          if (e instanceof ReadError) continue;
          throw e;
        }
        if (hits(names)) {
          out.push({ id: x.id, title: x.title });
          break;
        }
      }
    }
    return out;
  });
}
