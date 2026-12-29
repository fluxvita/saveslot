// What an owner asks for about sharing an Artifact and confirms elsewhere: an invitation, the share
// with who accepted it, and resuming a paused one; and withdrawing, which is done at once
// (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own Artifact»).

import type { ArtifactSharesResult, ShareChanges, ShareGives } from "@fluxvita/saveslot-contract";
import { type ReactNode, useState } from "react";
import type { WebError } from "../client.ts";
import { useAsk, useFresh } from "../hooks/useAsked.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import type { SharedStrings } from "../i18n-shared.ts";
import { titlesOf } from "../share-titles.ts";
import { ActionDialog } from "./ActionDialog.tsx";
import { type AskDialogProps, askRefusal, Fresh } from "./AskDialogs.tsx";
import { NameDialog, NameShown, type OwnName } from "./NameDialog.tsx";

/** `id`: of the invitation accepted, or of the paused share. */
export type ShareStep =
  | { readonly kind: "invite" }
  | { readonly kind: "confirm"; readonly id: string }
  | { readonly kind: "resume"; readonly id: string };

/** Who and what one is about; for an invitation only what it gives. */
interface Subject {
  readonly gives: ShareGives;
  readonly acceptance?: string;
  readonly account?: string;
  readonly code?: string;
  readonly changes?: ShareChanges;
}

/** As `artifact.shares` gives it now; undefined: it cannot be done now. */
function subjectOf(step: ShareStep, now: ArtifactSharesResult): Subject | undefined {
  if (now.gives === undefined) return undefined;
  if (step.kind === "invite") return { gives: now.gives };
  const found =
    step.kind === "confirm"
      ? now.invitations.find((x) => x.id === step.id)
      : now.shares.find((x) => x.share === step.id);
  // With nobody to name it is not offered, as where it is confirmed.
  if (found?.acceptance === undefined || found.account === undefined) return undefined;
  return {
    gives: now.gives,
    acceptance: found.acceptance,
    account: found.account,
    ...("code" in found && found.code !== undefined ? { code: found.code } : {}),
    ...("changes" in found && found.changes !== undefined ? { changes: found.changes } : {}),
  };
}

export function ShareDialog({
  client,
  artifactId,
  title,
  blocks,
  step,
  place,
  onDone,
  ...p
}: AskDialogProps & {
  readonly artifactId: string;
  /** The Artifact's. */
  readonly title: string;
  /** The Artifact's, to name its queries by. */
  readonly blocks: readonly unknown[];
  readonly step: ShareStep;
  readonly place: string;
}) {
  const s = getStrings(p.locale);
  const t = s.shared;
  const ask = useAsk(client);
  // Read now: what is asked for is what is shown here, not what the drawer read earlier.
  const { value: now, failed } = useFresh(
    (signal) => client.listShares(artifactId, signal),
    p.onUnauthorized,
  );
  const about = now === undefined ? undefined : subjectOf(step, now);
  const [naming, setNaming] = useState(false);
  const [renamed, setRenamed] = useState<OwnName>();
  const refusal = (e: WebError) => {
    const words = askRefusal(p.locale)(e);
    if (words === undefined) return e.reason === undefined ? undefined : t.refused[e.reason];
    return step.kind === "invite" && e.reason === "quota" ? `${words} ${t.inviteQuota}` : words;
  };
  // The name's dialog is beside this one, not inside it: what is below an open one is inert.
  return (
    <>
      <ActionDialog
        {...p}
        title={{ invite: t.invite, confirm: t.confirm, resume: t.resume }[step.kind]}
        confirm={s.asked.submit}
        note={s.asked.notYet}
        noAnswer={s.asked.noAnswer}
        ready={about !== undefined && failed === undefined}
        refusal={refusal}
        run={async () => {
          if (about === undefined) return;
          if (about.acceptance === undefined) {
            await ask(
              { kind: "artifact.share_invite", place, target: artifactId, name: title },
              { artifactId },
              (key) => client.inviteToShare(artifactId, key),
            );
          } else {
            const { acceptance } = about;
            const id = step.kind === "invite" ? "" : step.id;
            const named = step.kind === "confirm" ? { invitation: id } : { share: id };
            await ask(
              { kind: "artifact.share_confirm", place, target: id, name: about.account ?? "" },
              { artifactId, ...named, acceptance },
              (key) => client.confirmShare(artifactId, { ...named, acceptance }, key),
            );
          }
          onDone();
        }}
      >
        <Fresh failed={failed} loading={now === undefined} locale={p.locale}>
          {about === undefined ? (
            <p className="wv-hint-text">{t.whyNot(now?.blocked)}</p>
          ) : (
            <>
              {about.account !== undefined && (
                <dl className="wv-share-facts">
                  <dt>{step.kind === "confirm" ? t.account : t.accountOnly}</dt>
                  <dd>{about.account}</dd>
                  {about.code !== undefined && (
                    <>
                      <dt>{t.code}</dt>
                      <dd className="num">{about.code}</dd>
                    </>
                  )}
                </dl>
              )}
              {step.kind === "confirm" && <p className="wv-hint-text">{t.codeHint}</p>}
              {step.kind === "invite" && (
                <NameShown
                  client={client}
                  locale={p.locale}
                  changed={renamed}
                  onEdit={() => setNaming(true)}
                  onUnauthorized={p.onUnauthorized}
                />
              )}
              {about.changes !== undefined && <Changes changes={about.changes} t={t} />}
              <Gives gives={about.gives} blocks={blocks} t={t} />
              <ul className="wv-share-notes">
                {step.kind === "invite" && <li>{t.confirmLater}</li>}
                <li>{t.live}</li>
                <li>{t.agentWords}</li>
                <li>{t.notTakenBack}</li>
              </ul>
            </>
          )}
        </Fresh>
      </ActionDialog>
      {naming && (
        <NameDialog
          client={client}
          locale={p.locale}
          onClose={() => setNaming(false)}
          onDone={(name) => {
            setRenamed(name);
            setNaming(false);
          }}
          onUnauthorized={p.onUnauthorized}
        />
      )}
    </>
  );
}

/** What the other account sees. */
export function Gives({
  gives,
  blocks,
  t,
}: {
  readonly gives: ShareGives;
  readonly blocks: readonly unknown[];
  readonly t: SharedStrings;
}) {
  const queries = Object.entries(gives.columns);
  return (
    <dl className="wv-share-facts">
      <dt>{t.columns}</dt>
      {queries.length === 0 && <dd>{t.none}</dd>}
      {queries.map(([query, columns]) => {
        const titles = titlesOf(query, blocks);
        return (
          <dd key={query}>
            {titles.length > 0 ? titles.join(", ") : <code>{query}</code>}: {columns.join(", ")}
            {titles.length > 0 && <code className="wv-share-query">{query}</code>}
          </dd>
        );
      })}
      <dt>{t.params}</dt>
      <dd>{gives.params.length === 0 ? t.none : gives.params.join(", ")}</dd>
    </dl>
  );
}

/** What of it is no longer as it was confirmed: all of it, each query and parameter old and new. */
function Changes({ changes: c, t }: { readonly changes: ShareChanges; readonly t: SharedStrings }) {
  const columns = (list: ShareChanges["columns_added"]) =>
    list.map((x) => `${x.query}.${x.column}`).join(", ");
  return (
    <section className="wv-ask-changes wv-share-changes">
      <h3>{t.changes}</h3>
      {c.queries.length > 0 && <p>{t.moreRows}</p>}
      {c.queries.map((x) => (
        <Turned key={x.name} title={t.query(x.name)} before={x.before} after={x.after} t={t} />
      ))}
      {c.params.map((x) => (
        <Turned key={x.name} title={t.param(x.name)} before={x.before} after={x.after} t={t} />
      ))}
      <ul>
        {c.columns_added.length > 0 && <li>{t.columnsAdded(columns(c.columns_added))}</li>}
        {c.columns_removed.length > 0 && <li>{t.columnsRemoved(columns(c.columns_removed))}</li>}
        {c.tables.map((x) => (
          <li key={x.table}>
            {x.name === undefined ? t.tableGone(x.table) : t.tableChanged(x.name, x.changed)}
          </li>
        ))}
        {c.timezone && <li>{t.timezone}</li>}
      </ul>
    </section>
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

/** Withdraws an invitation or a share, or takes off the list one that nobody can use. */
export function WithdrawDialog({
  title,
  confirm,
  children,
  run,
  ...p
}: {
  readonly title: string;
  readonly confirm: string;
  readonly children: ReactNode;
  readonly run: () => Promise<void>;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const t = getStrings(p.locale).shared;
  return (
    <ActionDialog
      {...p}
      danger
      title={title}
      confirm={confirm}
      noAnswer={t.withdrawNoAnswer}
      refusal={(e) => (e.code === "not_found" ? t.withdrawGone : undefined)}
      run={run}
    >
      <p className="wv-hint-text">{children}</p>
    </ActionDialog>
  );
}
