// What the others see of a shared Artifact, and what changed since that was last agreed to
// (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own Artifact»). Shows visible blocks by
// their page titles and display labels first, while keeping every underlying query and field name
// accessible one step further in.

import type { ArtifactEvaluation, ShareChanges, ShareGives } from "@fluxvita/saveslot-contract";
import type { ViewerLocale } from "../i18n.ts";
import type { SharedStrings } from "../i18n-shared.ts";
import { givesByBlock, paramLabels, titlesOf } from "../share-titles.ts";

export function Gives({
  gives,
  blocks,
  specParams,
  evaluation,
  locale,
  t,
  open = false,
}: {
  /** Without the parameters: nobody it is shown to switches any. */
  readonly gives: Pick<ShareGives, "columns"> & {
    readonly params: ShareGives["params"] | undefined;
  };
  readonly blocks: readonly unknown[];
  readonly specParams?: unknown;
  readonly evaluation?: ArtifactEvaluation | undefined;
  readonly locale: ViewerLocale;
  readonly t: SharedStrings;
  readonly open?: boolean;
}) {
  const view = givesByBlock(gives, blocks, {
    evaluation,
    locale,
    blockTypes: t.blockTypes,
  });
  const params = gives.params === undefined ? undefined : paramLabels(gives.params, specParams);
  const summaryLabel = view.blocks.length > 0 ? t.givesCount(view.blocks.length) : t.gives;

  return (
    <details className="wv-share-fold wv-share-gives" open={open || undefined}>
      <summary>{summaryLabel}</summary>
      <div className="wv-share-gives-body">
        {view.blocks.length === 0 ? (
          <p className="wv-hint-text">{t.none}</p>
        ) : (
          <ul className="wv-share-blocks">
            {view.blocks.map((b) => (
              <li key={b.key} className="wv-share-block-row">
                <div className={`wv-share-block-title${b.untitled ? " is-untitled" : ""}`}>
                  {b.fallbackQuery ? <code>{b.title}</code> : b.title}
                </div>
                {b.labels.length > 0 && (
                  <div className="wv-share-cols">
                    {b.labels.map((label) => (
                      <span key={label} className="wv-share-col">
                        {label}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {params !== undefined && (
          <div className="wv-share-params">
            <span className="wv-share-params-label">{t.params}</span>
            {params.length === 0 ? (
              <span className="wv-hint-text">{t.none}</span>
            ) : (
              <div className="wv-share-cols">
                {params.map((p) => (
                  <span key={p.name} className="wv-share-col">
                    {p.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {(view.rawQueries.length > 0 || (params !== undefined && params.length > 0)) && (
          <details className="wv-share-raw">
            <summary>{t.givesRawToggle}</summary>
            <p className="wv-hint-text wv-share-raw-note">{t.givesNames}</p>
            <dl className="wv-share-raw-list">
              {view.rawQueries.map((q) => (
                <div key={q.query} className="wv-share-raw-item">
                  <dt>
                    <code>{q.query}</code>
                    {q.blockTitles.length > 0 && (
                      <span className="wv-share-raw-blocks">{q.blockTitles.join(" · ")}</span>
                    )}
                  </dt>
                  <dd>
                    {q.columns.map((col) => (
                      <code key={col} className="wv-share-raw-col">
                        {col}
                      </code>
                    ))}
                  </dd>
                </div>
              ))}
              {params !== undefined && params.length > 0 && (
                <div className="wv-share-raw-item">
                  <dt>{t.params}</dt>
                  <dd>
                    {params.map((p) => (
                      <code key={p.name} className="wv-share-raw-col">
                        {p.name}
                      </code>
                    ))}
                  </dd>
                </div>
              )}
            </dl>
          </details>
        )}
      </div>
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
      <details className="wv-share-fold wv-share-diff-fold">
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
