// One step back of the control database's tables, in place (02-architecture §8 «The control
// database's upgrade»): the formats this version made taken back to those of 0.7.0, for a
// deployment that has to go back to it without putting a backup back. Only this step: a group of
// any other format refuses all of it, and nothing is changed.
//
// It runs in a process that holds the server lock alone (the caller's to see to), in one
// transaction for every group, so that it is never half done. What an older version cannot hold is
// lost, and `downgradePlan` says how much of it there is: the shares nobody has opened yet (an
// index row there needs an account), the addresses of the others, and every link, with what is
// public by one (there are no links there). The tenants'
// databases are not touched: the shares left in them without an index row give nobody access, and
// are ended by the clean-up once this version runs again.

import type { ReadTx, Tx } from "@fluxvita/saveslot-kernel";
import {
  formatState,
  refusalOf,
  type TableFormat,
  TableFormatError,
  type TableGroup,
  unknownGroupRefusal,
} from "./control-tables.ts";
import { type ControlDb, ControlPlaneError } from "./server-control-plane.ts";

/** What takes a group from this version's format to the one before: the reverse of its last step. */
const STEPS_BACK: Partial<Record<TableGroup, { readonly from: number; readonly run: string }>> = {
  control: {
    from: 8,
    run: `DROP TABLE artifact_links;
      DELETE FROM artifact_share_index WHERE user_id IS NULL;
      DROP INDEX artifact_share_index_email;
      ALTER TABLE artifact_share_index
        DROP CONSTRAINT artifact_share_index_whose,
        DROP COLUMN email,
        DROP COLUMN from_name,
        ALTER COLUMN user_id SET NOT NULL,
        ALTER COLUMN account_name SET NOT NULL;
      ALTER TABLE anchors DROP COLUMN deletion_count`,
  },
  external: { from: 5, run: "ALTER TABLE external_logins DROP COLUMN email" },
  web: {
    from: 2,
    run: "ALTER TABLE web_sessions DROP COLUMN email, DROP COLUMN has_auth_time",
  },
};

/** What going back would do: the groups it takes back (none: all are back already), and what is lost. */
export interface DowngradePlan {
  readonly groups: readonly {
    readonly tables: TableGroup;
    readonly from: number;
    readonly to: number;
  }[];
  /** Shares given to an address nobody has opened yet. */
  readonly unopenedShares: number;
  /** Every link given out, whoever can open it: none of them works any more. */
  readonly links: number;
  /** Artifacts anyone with the link can open; not those a restore has ended. */
  readonly publicArtifacts: number;
}

/**
 * What going back would do, read in `tx`. A group not made is left out; one of the format before
 * is back already. Any other format than those two refuses all (`<group>_format_mismatch`), as a
 * group this version does not know does; and so does a database without the control plane's own
 * tables (`control_not_initialized`), which is not this deployment's. `formats`: every group's.
 */
export async function downgradePlan(
  tx: ReadTx,
  formats: readonly TableFormat[],
): Promise<DowngradePlan> {
  const unknown = await unknownGroupRefusal(tx);
  if (unknown !== undefined) throw unknown;
  const groups: { tables: TableGroup; from: number; to: number }[] = [];
  for (const t of formats) {
    const s = await formatState(tx, t);
    if (s.state === "absent") {
      if (t.tables === "control")
        throw new ControlPlaneError(
          "control_not_initialized",
          "the control database has no tables of the control plane",
        );
      continue;
    }
    const back = STEPS_BACK[t.tables];
    if (s.state === "current") {
      if (back === undefined) continue;
      if (back.from !== t.current) throw notThisStep(t, t.current);
      groups.push({ tables: t.tables, from: back.from, to: back.from - 1 });
    } else if (s.state === "unknown") {
      throw refusalOf(t, s);
    } else if (back === undefined || s.format !== back.from - 1) {
      throw notThisStep(t, s.format);
    }
  }
  if (!groups.some((g) => g.tables === "control")) {
    return { groups, unopenedShares: 0, links: 0, publicArtifacts: 0 };
  }
  const n = await tx.query<{ unopened: unknown; links: unknown; public: unknown }>(
    `SELECT (SELECT count(*) FROM artifact_share_index WHERE user_id IS NULL) AS unopened,
            (SELECT count(*) FROM artifact_links) AS links,
            (SELECT count(*) FROM artifact_links l
               WHERE l.public_share IS NOT NULL AND l.public_restore_count = COALESCE(
                 (SELECT a.restore_count FROM anchors a WHERE a.tenant = l.tenant), 0)) AS public`,
  );
  return {
    groups,
    unopenedShares: Number(n.rows[0]?.unopened),
    links: Number(n.rows[0]?.links),
    publicArtifacts: Number(n.rows[0]?.public),
  };
}

const notThisStep = (t: TableFormat, format: number) =>
  new TableFormatError(
    `${t.tables}_format_mismatch`,
    t.tables,
    `the ${t.tables} tables are of format ${format}, which this version does not take back`,
  );

/** Takes the groups back, all in one transaction, and gives what it did. */
export async function downgradeTables(
  db: Pick<ControlDb, "write">,
  formats: readonly TableFormat[],
): Promise<DowngradePlan> {
  return await db.write(async (tx: Tx) => {
    for (const t of formats) await tx.query("SELECT pg_advisory_xact_lock($1)", [t.lock]);
    const plan = await downgradePlan(tx, formats);
    for (const g of plan.groups) {
      await tx.exec((STEPS_BACK[g.tables] as { readonly run: string }).run);
      const t = formats.find((x) => x.tables === g.tables) as TableFormat;
      await tx.query("UPDATE control_meta SET value = $1 WHERE key = $2", [String(g.to), t.key]);
    }
    return plan;
  });
}
