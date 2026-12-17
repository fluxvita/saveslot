// The groups of the control database's tables together (02-architecture §8 «The control database's upgrade»),
// as the host checks and upgrades them, with a way for tests to put another format and other steps
// in place of a group's (no group but the control plane's has an earlier format yet, so a test of
// the mechanism makes one up, as a tenant storage's `formatUpgrade` does).

import { TABLE_GROUPS, type TableFormat, type TableGroup } from "./control-tables.ts";
import { EXTERNAL_TABLES } from "./external-identity.ts";
import { ACCOUNTS_TABLES } from "./local-accounts.ts";
import { OAUTH_TABLES } from "./oauth-store.ts";
import { CONTROL_TABLES } from "./server-control-plane.ts";
import { WEB_TABLES } from "./web-sessions.ts";

/** Each group's format, by group. */
export type TableFormats = Readonly<Record<TableGroup, TableFormat>>;

/** For tests only: a group's format, the oldest it upgrades, and its steps, in place of its own. */
export type TableFormatOverrides = Partial<
  Record<TableGroup, Partial<Pick<TableFormat, "current" | "oldest" | "steps">>>
>;

/** This version's groups, with `over` in place of a group's own where given (tests only). */
export function tableFormats(over: TableFormatOverrides = {}): TableFormats {
  const own: TableFormats = {
    control: CONTROL_TABLES,
    oauth: OAUTH_TABLES,
    accounts: ACCOUNTS_TABLES,
    external: EXTERNAL_TABLES,
    web: WEB_TABLES,
  };
  const out = {} as Record<TableGroup, TableFormat>;
  for (const g of TABLE_GROUPS) out[g] = { ...own[g], ...over[g] };
  return out;
}

/** The groups in the order they are checked and upgraded. */
export const inOrder = (f: TableFormats): readonly TableFormat[] => TABLE_GROUPS.map((g) => f[g]);
