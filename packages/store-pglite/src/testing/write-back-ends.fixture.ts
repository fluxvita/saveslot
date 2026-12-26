// Histories in which a revert's write-back ends where another write makes the giver of a state stop
// (09-event-format §5.7 `deps`), sent through the write operation: the same for this version and for
// a release whose write-backs did not name that write (before 0.6.1), so that both logs can be
// deleted from alike. Read by write-back-ends-sample-make.test.ts, copied with it into the
// release's worktree, and by write-back-ends-sample.test.ts. Fictional data.

import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

export const TENANT = `tn_${"6".repeat(26)}`;
export const USER = `u_${"1".repeat(26)}`;

/** The clock: a minute an operation, from `start`. */
export function clock(start: string) {
  let minute = 0;
  return () => new Date(Date.parse(start) + ++minute * 60_000).toISOString();
}
export const contextOf = (now: string) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now,
    confirmation: null,
  });

/** One entity for each: the words whose sources are deleted, in turn. */
export const CASES: readonly { readonly name: string; readonly deleted: readonly string[] }[] = [
  { name: "one", deleted: ["fill"] },
  { name: "two", deleted: ["undone"] },
  { name: "three", deleted: ["fill", "undone"] },
  { name: "four", deleted: ["undone", "fill"] },
  { name: "five", deleted: ["hole"] },
  { name: "six", deleted: ["fill"] },
];

/** The entity whose deletion the writer of the log confirms too, and leaves pending. */
export const CONFIRMED = "six";

/** Confirms the deletion of the source of `words` said about `name`; gives the deletion's ID. */
export async function confirmOf(
  store: TenantStore,
  anchor: AnchorStore,
  now: () => string,
  name: string,
  words: string,
  handle: string,
): Promise<string> {
  const source = await store.read(async (tx) =>
    (
      await tx.query<{ id: string }>(
        `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND c.body LIKE $1`,
        [`%"${name}: ${words}"%`],
      )
    ).rows.map((x) => x.id),
  );
  const { binding } = await previewDeletion(store, { sources: source });
  const d: Any = await confirmDeletion(store, anchor, contextOf(now()), { binding, handle });
  return d.deletion.id;
}

/** The day only the write in the hole of `name`'s entity states. */
export const dayOf = (name: string) => `2025-05-${11 + CASES.findIndex((c) => c.name === name)}`;

export interface Sent {
  readonly name: string;
  readonly entity: string;
  /** The deletion left pending (`CONFIRMED`). */
  readonly deletion?: string;
}

/**
 * On each entity: a plan; a revoke of a time of it ("hole"); a value over a part of that ("fill");
 * a revoke meeting the end of the fill ("undone"), taken back: existence is written back in two
 * stretches, which meet where the fill ends.
 */
export async function writeHistories(
  store: TenantStore,
  anchor: AnchorStore,
  now: () => string,
): Promise<Sent[]> {
  const ctx = () => contextOf(now());
  await createTenant(store, ctx());
  await schemaDraft(store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "a plan over time",
          time: { type: "state", granularity: "date" },
          fields: [
            { name: "title", type: "text", required: true, description: "what" },
            { name: "notes", type: "text", description: "more" },
          ],
        },
      ],
    },
  } as never);
  const out: Sent[] = [];
  for (const { name } of CASES) {
    let ver: string | undefined;
    let entity: string | undefined;
    const send = async (words: string, op: Record<string, unknown>): Promise<Any> => {
      const r: Any = await write(store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: `${name}: ${words}` }],
        ops: [{ table: "plans", ...(entity === undefined ? {} : { entity, ver }), ...op }],
      } as never);
      entity ??= r.ops[0].target.entity as string;
      ver = r.ops[0].ver as string;
      return r;
    };
    await send("plan", { intent: "insert", valid_from: "2025-01-22", set: { title: `${name} a` } });
    await send("hole", { intent: "revoke", valid_from: "2025-03-04", valid_to: "2025-08-01" });
    await send("fill", {
      intent: "update",
      valid_from: "2025-03-22",
      valid_to: dayOf(name),
      set: { title: `${name} b` },
    });
    const undone = await send("undone", {
      intent: "revoke",
      valid_from: "2025-04-13",
      valid_to: "2025-07-22",
    });
    await send("back", { revert: { undo: undone.seq } });
    out.push({
      name,
      entity: entity as unknown as string,
      ...(name === CONFIRMED
        ? { deletion: await confirmOf(store, anchor, now, name, "fill", "dc_release") }
        : {}),
    });
  }
  return out;
}
