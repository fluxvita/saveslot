// The text of sharing an Artifact (06-cli §4, the `saveslot artifact` rows; 12-artifacts/06-sharing):
// who can open it, the shares, and what changed since one was given. The other account's name, column names and queries were written elsewhere: untrusted.

import type { ArtifactShare, ArtifactSharesResult, ShareChanges } from "@fluxvita/saveslot-client";
import { type Static, TEXTS } from "../texts.ts";
import { code, id, join, type Line, type Part, t, time, untrusted, words } from "./text.ts";

const SHARE_STATES: ReadonlySet<string> = new Set([
  "active",
  "not_opened",
  "expired",
  "paused",
  "source_removed",
  "restored",
  "account_unknown",
]);

const names = (xs: readonly string[]): Part[] =>
  join(
    xs.map((x) => [untrusted(x)]),
    t`, `,
  );

/** Why an Artifact, or a paused share, cannot be shared now. */
export const blockedText = (why: string | undefined): Static =>
  why === "share_linked_table" ? TEXTS.shareLinkedTable : TEXTS.shareUnavailable;

/** A declaration as it was or is: its SQL as text, the rest as JSON, no line of it on its own. */
function declared(lead: Static, x: Readonly<Record<string, unknown>> | undefined): Line[] {
  if (x === undefined) return [t`    ${words(lead)} ${words(TEXTS.shareAbsent)}`];
  const { sql, ...rest } = x;
  return [
    ...(typeof sql === "string" ? [t`    ${words(lead)} ${untrusted(sql)}`] : []),
    ...(typeof sql !== "string" || Object.keys(rest).length > 0
      ? [t`    ${words(lead)} ${untrusted(JSON.stringify(rest))}`]
      : []),
  ];
}

/** What changed since the share was confirmed: a query and a parameter in full, before and after. */
export function changesLines(c: ShareChanges): Line[] {
  const both = (
    lead: Static,
    xs: readonly {
      name: string;
      before?: Record<string, unknown>;
      after?: Record<string, unknown>;
    }[],
  ) =>
    xs.flatMap((x) => [
      t`  ${words(lead)} ${untrusted(x.name)}`,
      ...declared(TEXTS.shareBefore, x.before),
      ...declared(TEXTS.shareAfter, x.after),
    ]);
  const columns = (lead: Static, xs: ShareChanges["columns_added"]): Line[] =>
    xs.length === 0 ? [] : [t`  ${words(lead)} ${names(xs.map((x) => `${x.query}.${x.column}`))}`];
  return [
    [words(TEXTS.shareChanged)],
    ...(c.queries.length > 0 ? [t`  ${words(TEXTS.shareMoreRows)}`] : []),
    ...both(TEXTS.shareQuery, c.queries),
    ...both(TEXTS.shareParam, c.params),
    ...columns(TEXTS.shareColumnsAdded, c.columns_added),
    ...columns(TEXTS.shareColumnsRemoved, c.columns_removed),
    ...c.tables.map(
      (x) => t`  ${words(TEXTS.shareTable)} ${untrusted(x.name ?? x.table)}: ${names(x.changed)}`,
    ),
    ...(c.timezone === true ? [t`  ${words(TEXTS.shareTimezone)}`] : []),
  ];
}

const shareLine = (s: ArtifactShare): Part[] =>
  t`${id(s.share)} ${code(s.state, SHARE_STATES)}${
    s.email !== undefined ? t` · ${untrusted(s.email)}` : []
  }${s.account !== undefined ? t` · ${untrusted(s.account)}` : []}${
    s.added_at !== undefined ? t` · ${words(TEXTS.shareAddedAt)} ${time(s.added_at)}` : []
  }`;

const changedLines = (x: Pick<ArtifactShare, "changes" | "blocked">): Line[] => [
  ...(x.changes !== undefined ? changesLines(x.changes) : []),
  ...(x.blocked !== undefined ? [t`  ${words(blockedText(x.blocked))}`] : []),
];

/** `saveslot artifact shares <ar_…>`: who can open it, then a line each; for a paused one, what changed. */
export function sharesLines(r: ArtifactSharesResult): Line[] {
  return [
    [words(r.access === "anyone" ? TEXTS.shareAnyone : TEXTS.shareAdded)],
    ...(r.public !== undefined
      ? [
          t`${words(TEXTS.sharePublic)} ${code(r.public.state, SHARE_STATES)}${
            r.public.published_at !== undefined
              ? t` · ${words(TEXTS.shareSince)} ${time(r.public.published_at)}`
              : []
          }`,
          ...changedLines(r.public),
        ]
      : []),
    ...(r.shares.length === 0 ? [[words(TEXTS.shareNone)]] : []),
    ...r.shares.flatMap((s) => [shareLine(s), ...changedLines(s)]),
  ];
}
