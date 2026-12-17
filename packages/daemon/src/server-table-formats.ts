// The control database's groups of tables as the server commands check them (02-architecture
// §8 «The control database's upgrade»; 06-cli §4.1): only `server start` and `server init`, holding the server lock
// alone, upgrade an older format; every other command, and either of those without the lock alone,
// refuses it with exit code 5 and changes nothing.

import {
  checkTableFormats,
  inOrder,
  TableFormatError,
  type TableFormats,
} from "@fluxvita/saveslot-service";
import type { ServerCommandIO } from "./server-command-io.ts";
import { TEXTS } from "./texts.ts";

/**
 * A group's format refused, said on stderr: older (`older` names what upgrades it), one this
 * version does not know, or a step of the upgrade that failed. Its exit code: 5.
 */
export function sayFormatRefused(e: TableFormatError, io: Pick<ServerCommandIO, "err">): 5 {
  if (e.code === "control_upgrade_failed") {
    io.err(TEXTS.server.controlUpgradeFailed(e.tables, e.step ?? "", e.sqlState));
  } else if (e.code === "unknown_table_group") {
    io.err(TEXTS.server.unknownTableGroup(e.group ?? "", e.since));
  } else if (e.code.endsWith("_format_old")) {
    io.err(TEXTS.server.controlTablesOld(e.tables));
  } else {
    io.err(TEXTS.server.startRefused(e.tables, "format"));
  }
  return 5;
}

/**
 * Every group made checked, before anything is opened (`server user …`, `server restore`): an
 * older format or one this version does not know is said on stderr, and its exit code given (5).
 */
export async function refuseFormats(
  db: Parameters<typeof checkTableFormats>[0],
  formats: TableFormats,
  io: Pick<ServerCommandIO, "err">,
): Promise<5 | undefined> {
  try {
    await checkTableFormats(db, inOrder(formats));
    return undefined;
  } catch (e) {
    if (e instanceof TableFormatError) return sayFormatRefused(e, io);
    throw e;
  }
}
