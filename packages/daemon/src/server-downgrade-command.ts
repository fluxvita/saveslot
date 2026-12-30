// `saveslot server downgrade [--yes]` (06-cli §4.1; 02-architecture §8 «The control database's
// upgrade»): the control database's tables taken one step back in place, to the formats of 0.7.0,
// with no server running. What is lost is said first, and asked about on the terminal unless
// `--yes`. Exit codes: 5 for a format it does not take back, or no tables at all; 7 when the control database cannot be
// reached or a server runs on it; 8 not confirmed; 130 at Ctrl-C at the question.

import { parseArgs } from "node:util";
import {
  ControlPlaneError,
  type DowngradePlan,
  downgradePlan,
  downgradeTables,
  inOrder,
  raiseServerGeneration,
  TableFormatError,
  tableFormats,
} from "@fluxvita/saveslot-service";
import { type ControlDatabase, openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import type { ServerCommandIO } from "./server-command-io.ts";
import type { ServerConfig } from "./server-config.ts";
import { releaseServerLock, takeServerLock } from "./server-lock.ts";
import { openControllingTerminal } from "./server-password.ts";
import { sayFormatRefused } from "./server-table-formats.ts";
import { TEXTS } from "./texts.ts";

export interface DowngradeTarget {
  readonly yes: boolean;
}

/** `server downgrade`'s arguments; a number is the exit code of a usage error. */
export function downgradeTarget(
  rest: readonly string[],
  io: Pick<ServerCommandIO, "err">,
): DowngradeTarget | number {
  try {
    const { values } = parseArgs({
      args: [...rest],
      options: { yes: { type: "boolean" } },
      strict: true,
      allowPositionals: false,
    });
    return { yes: values.yes === true };
  } catch {
    io.err(TEXTS.usage(TEXTS.server.downgradeUsage));
    return 2;
  }
}

/** Runs `saveslot server downgrade`; resolves with the exit code. */
export async function serverDowngrade(
  config: ServerConfig,
  target: DowngradeTarget,
  io: ServerCommandIO,
): Promise<number> {
  let db: ControlDatabase;
  try {
    db = await (io.openControl ?? ((at) => openControlDatabase(at.cell, at.database)))(
      config.control,
    );
  } catch {
    io.err(TEXTS.server.controlUnreachable);
    return 7;
  }
  try {
    // Alone from before the question to the end: what was said is what is done.
    if (!(await takeServerLock(db))) {
      io.err(TEXTS.server.downgradeNeedsAlone);
      return 7;
    }
    try {
      const formats = inOrder(tableFormats(io.tableFormats));
      const plan = await db.read((tx) => downgradePlan(tx, formats));
      if (plan.groups.length === 0) {
        io.out(TEXTS.server.downgradeNothing);
        return 0;
      }
      io.out(TEXTS.server.downgradePlan(plan));
      if (!target.yes) {
        const no = await askFirst(io);
        if (no !== undefined) return no;
      }
      // As an upgrade does: a server whose connection broke meanwhile gives up.
      await raiseServerGeneration(db);
      const done: DowngradePlan = await downgradeTables(db, formats);
      io.out(TEXTS.server.downgraded(done));
      return 0;
    } catch (e) {
      if (e instanceof TableFormatError) {
        if (e.code === "unknown_table_group") return sayFormatRefused(e, io);
        io.err(TEXTS.server.downgradeRefused(e.tables));
        return 5;
      }
      if (e instanceof ControlPlaneError && e.code === "control_not_initialized") {
        io.err(TEXTS.server.downgradeNoTables);
        return 5;
      }
      throw e;
    } finally {
      await releaseServerLock(db).catch(() => {});
    }
  } finally {
    await db.close();
  }
}

/** Asked on the terminal: none for yes, else the exit code. */
async function askFirst(io: ServerCommandIO): Promise<number | undefined> {
  const terminal = (io.terminal ?? openControllingTerminal)();
  if (terminal === undefined) {
    io.err(TEXTS.server.downgradeNeedsYes);
    return 8;
  }
  let answer: string;
  try {
    answer = await terminal.readHidden(TEXTS.server.downgradeAsk);
  } catch {
    return 130;
  } finally {
    terminal.close();
  }
  if (/^y(es)?$/i.test(answer.trim())) return undefined;
  io.err(TEXTS.server.nothingDone);
  return 8;
}
