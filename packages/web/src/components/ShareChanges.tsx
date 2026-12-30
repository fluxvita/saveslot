// What the others see of a shared Artifact, and what changed since that was last agreed to
// (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own Artifact»). The names of queries and
// columns are inside what is folded, or beside the title a person knows them by.

import type { ShareChanges, ShareGives } from "@fluxvita/saveslot-contract";
import type { SharedStrings } from "../i18n-shared.ts";
import { titlesOf } from "../share-titles.ts";

export function Gives({
  gives,
  blocks,
  t,
  open = false,
}: {
  /** Without the parameters: nobody it is shown to switches any. */
  readonly gives: Pick<ShareGives, "columns"> & {
    readonly params: ShareGives["params"] | undefined;
  };
  readonly blocks: readonly unknown[];
  readonly t: SharedStrings;
  readonly open?: boolean;
}) {
  const queries = Object.entries(gives.columns);
  return (
    <details className="wv-share-fold" open={open || undefined}>
      <summary>{t.gives}</summary>
      <p className="wv-hint-text">{t.givesNames}</p>
      <dl className="wv-share-facts">
        {queries.length === 0 && <dd>{t.none}</dd>}
        {queries.map(([query, columns]) => {
          const titles = titlesOf(query, blocks);
          return (
            <dd key={query}>
              {titles.length > 0 ? titles.join(", ") : <code>{query}</code>}: {columns.join(", ")}
            </dd>
          );
        })}
        {gives.params !== undefined && (
          <>
            <dt>{t.params}</dt>
            <dd>{gives.params.length === 0 ? t.none : gives.params.join(", ")}</dd>
          </>
        )}
      </dl>
    </details>
  );
}

/** In a sentence each what changed, and all of it folded: each query and parameter old and new. */
export function WhatChanged({
  changes: c,
  blocks,
  t,
}: {
  readonly changes: ShareChanges;
  readonly blocks: readonly unknown[];
  readonly t: SharedStrings;
}) {
  const columns = (list: ShareChanges["columns_added"]) =>
    list.map((x) => `${x.query}.${x.column}`).join(", ");
  const other =
    c.params.length > 0 ||
    c.tables.length > 0 ||
    c.columns_removed.length > 0 ||
    c.columns_added.length > 0 ||
    c.timezone === true;
  return (
    <>
      <ul className="wv-share-notes">
        {c.queries.map((x) => {
          const titles = titlesOf(x.name, blocks);
          return (
            <li key={x.name}>{t.queryChanged(titles.length > 0 ? titles.join(", ") : x.name)}</li>
          );
        })}
        {other && <li>{t.otherChanged}</li>}
      </ul>
      <details className="wv-share-fold">
        <summary>{t.changes}</summary>
        <div className="wv-share-changes">
          {c.queries.map((x) => (
            <Turned key={x.name} title={t.query(x.name)} before={x.before} after={x.after} t={t} />
          ))}
          {c.params.map((x) => (
            <Turned key={x.name} title={t.param(x.name)} before={x.before} after={x.after} t={t} />
          ))}
          <ul>
            {c.columns_added.length > 0 && <li>{t.columnsAdded(columns(c.columns_added))}</li>}
            {c.columns_removed.length > 0 && (
              <li>{t.columnsRemoved(columns(c.columns_removed))}</li>
            )}
            {c.tables.map((x) => (
              <li key={x.table}>
                {x.name === undefined ? t.tableGone(x.table) : t.tableChanged(x.name, x.changed)}
              </li>
            ))}
            {c.timezone && <li>{t.timezone}</li>}
          </ul>
        </div>
      </details>
    </>
  );
}

function Turned({
  title,
  before,
  after,
  t,
}: {
  readonly title: string;
  readonly before: Record<string, unknown> | undefined;
  readonly after: Record<string, unknown> | undefined;
  readonly t: SharedStrings;
}) {
  return (
    <div>
      <h4>{title}</h4>
      <p>{t.before}</p>
      <Declared value={before} t={t} />
      <p>{t.after}</p>
      <Declared value={after} t={t} />
    </div>
  );
}

/** A query or a parameter as the Spec declares it: the SQL as it is written, the rest as JSON. */
function Declared({
  value,
  t,
}: {
  readonly value: Record<string, unknown> | undefined;
  readonly t: SharedStrings;
}) {
  if (value === undefined) return <p className="wv-hint-text">{t.absent}</p>;
  const { sql, ...rest } = value;
  const parts = [
    ...(sql === undefined ? [] : [typeof sql === "string" ? sql : JSON.stringify(sql)]),
    ...(Object.keys(rest).length > 0 || sql === undefined ? [JSON.stringify(rest, null, 2)] : []),
  ];
  return <pre className="wv-code-box wv-share-sql">{parts.join("\n")}</pre>;
}
