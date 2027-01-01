// `saveslot server tenant clear-left` (docs/zh-CN/spec/06-cli.md §4.1): clears the blocks deletions of
// earlier versions left in one tenant (03-deletion «Clearing what earlier versions left»): the list
// first, positions and kinds only, then y/N at the terminal, then what the list shows. Beside a
// running server, under the shared server lock.

import { parseArgs } from "node:util";
import {
  clearTenantLeft,
  openControlPlane,
  TableFormatError,
  type TenantId,
  tableFormats,
} from "@fluxvita/saveslot-service";
import { type ControlDatabase, openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { cellBackend } from "./run-server.ts";
import { logLine, type ServerRestoreIO } from "./server-command-io.ts";
import type { ServerConfig } from "./server-config.ts";
import { releaseSharedServerLock, tryShareServerLock } from "./server-lock.ts";
import { openControllingTerminal } from "./server-password.ts";
import { refuseFormats, sayFormatRefused } from "./server-table-formats.ts";
import { TEXTS } from "./texts.ts";

export interface ClearLeftTarget {
  readonly tenant: string;
  readonly yes: boolean;
}

/** The request, from the arguments after `clear-left`; a number is the exit code of a usage error. */
export function clearLeftTarget(
  args: readonly string[],
  io: Pick<ServerRestoreIO, "err">,
): ClearLeftTarget | number {
  try {
    const { values } = parseArgs({
      args: [...args],
      // Collected, so that one given twice is refused rather than the last one taken (06 §6.2).
      options: { tenant: { type: "string", multiple: true }, yes: { type: "boolean" } },
      strict: true,
      allowPositionals: false,
    });
    const [tenant, more] = values.tenant ?? [];
    if (tenant !== undefined && tenant !== "" && more === undefined)
      return { tenant, yes: values.yes === true };
  } catch {
    // The usage, below.
  }
  io.err(TEXTS.usage(TEXTS.server.clearLeftUsage));
  return 2;
}

/** Runs `saveslot server tenant clear-left`; resolves with the exit code. */
export async function serverClearLeft(
  config: ServerConfig,
  target: ClearLeftTarget,
  io: ServerRestoreIO,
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
    const formats = tableFormats(io.tableFormats);
    const refused = await refuseFormats(db, formats, io);
    if (refused !== undefined) return refused;
    if (!(await tryShareServerLock(db))) {
      io.err(TEXTS.server.tenantLockHeld);
      return 7;
    }
    try {
      const r = await clearTenantLeft({
        control: await openControlPlane(db, { format: formats.control }),
        backend: io.backend ?? cellBackend(config, logLine(io), io.formatUpgrade),
        tenant: target.tenant as TenantId,
        now: io.now ?? (() => new Date().toISOString()),
        confirm: async (left) => {
          io.out(TEXTS.server.leftToClear(target.tenant, left));
          return target.yes || (await agreed(io));
        },
      });
      if (r.kind === "cleared") {
        io.out(TEXTS.server.leftCleared(r.blocks));
        return 0;
      }
      if (r.kind === "none") {
        io.out(TEXTS.server.leftNone);
        return 0;
      }
      if (r.kind === "declined") return 8;
      if (r.kind === "not_served") {
        io.err(TEXTS.server.leftNotServed(r.why));
        return 5;
      }
      io.err(TEXTS.server.leftRefused(r.kind));
      return r.kind === "not_found" ? 4 : r.kind === "changed" ? 3 : 5;
    } catch (e) {
      if (e instanceof TableFormatError) return sayFormatRefused(e, io);
      throw e;
    } finally {
      await releaseSharedServerLock(db).catch(() => {});
    }
  } finally {
    await db.close();
  }
}

/** Asked at the controlling terminal; without one, nothing is done. */
async function agreed(io: ServerRestoreIO): Promise<boolean> {
  const terminal = (io.terminal ?? openControllingTerminal)();
  if (terminal === undefined) {
    io.err(TEXTS.server.leftNeedsYes);
    return false;
  }
  try {
    if (/^y(es)?$/i.test((await terminal.readHidden(TEXTS.server.leftAsk)).trim())) return true;
  } catch {
    // Interrupted at the question: not agreed.
  } finally {
    terminal.close();
  }
  io.err(TEXTS.server.nothingDone);
  return false;
}
