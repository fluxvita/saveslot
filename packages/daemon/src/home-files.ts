// The files of a running service under the home, apart from ./service.ts so that a process that
// only talks to the service does not load it.

import { join } from "node:path";

/** Paths under the home (06-cli §3 «Step by step»; 02-architecture §7). */
export const runDir = (home: string): string => join(home, "run");
export const lockDir = runDir;
export const pidFile = (home: string): string => join(runDir(home), "saveslot.pid");
export const socketFile = (home: string): string => join(runDir(home), "saveslot.sock");
/**
 * The last start's failure (02-architecture §8, local run state): `{at, reason}`, a stable code and
 * the system time, nothing else; written when the service fails or does not start, removed once one
 * is ready. Lost, `saveslot status` only says one line less.
 */
export const lastFailureFile = (home: string): string => join(runDir(home), "last-failure.json");
/**
 * The last start that became ready: how long it took and when (0600; `saveslot doctor` reads it).
 * Local running state only: lost or unreadable, doctor says there is no record.
 */
export const lastStartFile = (home: string): string => join(runDir(home), "last-start.json");
/** The service's log in the background (06-cli §3 «Step by step»). */
export const logFile = (home: string): string => join(runDir(home), "saveslot.log");
