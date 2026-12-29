// One's own name, for the people one shares with (docs/spec/13-web-viewer/05-browsing.md «One's own
// name»): to see, change and clear it, and the line of the invitation that says which one is shown.

import { useState } from "react";
import type { WebClient } from "../client.ts";
import { useFresh } from "../hooks/useAsked.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { formatError } from "../pending-helpers.ts";
import { ActionDialog } from "./ActionDialog.tsx";
import { Fresh } from "./AskDialogs.tsx";

/** In code points, as the service counts it (04-contract section 17 `tenants.rename`). */
const NAME_MAX = 64;

/** `name` undefined: none is filled in. */
export interface OwnName {
  readonly name?: string | undefined;
}

interface Props {
  readonly client: WebClient;
  readonly locale: ViewerLocale;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}

export function NameDialog({
  client,
  onDone,
  ...p
}: Props & { readonly onClose: () => void; readonly onDone: (now: OwnName) => void }) {
  const t = getStrings(p.locale).shared.own;
  const now = useFresh((signal) => client.ownName(signal), p.onUnauthorized);
  const [typed, setTyped] = useState<string>();
  const before = now.value?.name ?? "";
  const name = (typed ?? before).trim();
  const long = [...name].length > NAME_MAX;
  return (
    <ActionDialog
      {...p}
      title={t.title}
      confirm={name === "" && before !== "" ? t.clear : t.save}
      ready={now.value !== undefined && name !== before && !long}
      noAnswer={t.noAnswer}
      refusal={(e) => (e.code === "invalid_argument" ? t.malformed : undefined)}
      run={async () => onDone(await client.setOwnName(name === "" ? null : name))}
    >
      <Fresh failed={now.failed} loading={now.value === undefined} locale={p.locale}>
        <label className="wv-field">
          <span>{t.label}</span>
          <input
            className="wv-input"
            value={typed ?? before}
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
        {long && (
          <p className="wv-hint-text" role="status">
            {t.tooLong(NAME_MAX)}
          </p>
        )}
        <ul className="wv-share-notes">
          <li>{t.whoSees}</li>
          <li>{t.records}</li>
          <li>{t.without}</li>
        </ul>
      </Fresh>
    </ActionDialog>
  );
}

/** Which name an invitation shows. Not required: when it cannot be read, that is all it says. */
export function NameShown({
  client,
  locale,
  changed,
  onEdit,
  onUnauthorized,
}: Props & {
  /** As it was saved here since this was read. */
  readonly changed: OwnName | undefined;
  readonly onEdit: () => void;
}) {
  const s = getStrings(locale);
  const t = s.shared.own;
  const read = useFresh((signal) => client.ownName(signal), onUnauthorized);
  const now = changed ?? read.value;
  const words =
    now !== undefined
      ? (now.name ?? t.none)
      : read.failed !== undefined
        ? `${t.unread} ${formatError(read.failed)}`
        : s.loading;
  return (
    <dl className="wv-share-facts wv-own-name">
      <dt>{t.shown}</dt>
      <dd>
        <span>{words}</span>
        {now !== undefined && (
          <button type="button" className="wv-btn wv-btn-sm" onClick={onEdit}>
            {now.name === undefined ? t.fill : t.change}
          </button>
        )}
      </dd>
    </dl>
  );
}
