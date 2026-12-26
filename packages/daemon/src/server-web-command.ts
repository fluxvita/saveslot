// `saveslot server web revoke-all` (06-cli 4.1; 13-web-viewer/02-sessions §2.3): every web session
// and one-time code of the viewer voided, after the control database is restored from a backup and
// before it serves. Takes no server lock: it can run while the server runs. A deployment that never
// made the web tables has nothing to void.

import { parseArgs } from "node:util";
import { revokeAllWebSessions, tableFormats } from "@fluxvita/saveslot-service";
import { type ControlDatabase, openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import type { ServerRestoreIO } from "./server-command-io.ts";
import type { ServerConfig } from "./server-config.ts";
import { refuseFormats } from "./server-table-formats.ts";
import { TEXTS } from "./texts.ts";

/** `server web …`'s arguments: only `revoke-all`, with nothing after it; the usage otherwise (2). */
export function webTarget(
  rest: readonly string[],
  io: Pick<ServerRestoreIO, "err">,
): "revoke-all" | 2 {
  const [sub, ...more] = rest;
  if (sub !== "revoke-all") {
    io.err(TEXTS.usage(TEXTS.server.webUsage));
    return 2;
  }
  try {
    parseArgs({ args: [...more], options: {}, strict: true, allowPositionals: false });
  } catch {
    io.err(TEXTS.usage(TEXTS.server.webUsage));
    return 2;
  }
  return "revoke-all";
}

/** Runs `saveslot server web revoke-all`; resolves with the exit code. */
export async function serverWeb(config: ServerConfig, io: ServerRestoreIO): Promise<number> {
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
    // Every group's format first, as the other commands check them (02-architecture §8).
    const refused = await refuseFormats(db, tableFormats(io.tableFormats), io);
    if (refused !== undefined) return refused;
    const { sessions, codes, pending } = await revokeAllWebSessions(db);
    io.out(TEXTS.server.webRevoked(sessions, codes, pending));
    return 0;
  } finally {
    await db.close();
  }
}
