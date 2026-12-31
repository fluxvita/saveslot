// The layout editor's drawer (`PATCH /web/artifacts/{id}`): the editor is the Artifact components'
// (LayoutEditor, display part only); the drawer sends the update it emits and words a refusal.

import { LayoutEditor, type LayoutUpdate } from "@fluxvita/saveslot-ui";
import { useState } from "react";
import { type WebClient, WebError } from "../client.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { Overlay } from "./Overlay.tsx";

export function LayoutEditorDrawer({
  client,
  artifactId,
  baseRev,
  rawSpec,
  serviceVersion,
  locale,
  onClose,
  onSaved,
  onOutdated,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly artifactId: string;
  readonly baseRev: string;
  readonly rawSpec: Record<string, unknown>;
  readonly serviceVersion: string;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  readonly onSaved: (rev: number) => void;
  readonly onOutdated: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outdated, setOutdated] = useState(false);
  const handleSave = async (update: LayoutUpdate) => {
    setSaving(true);
    setError(null);
    setOutdated(false);
    try {
      const res = await client.updateArtifact(artifactId, update);
      onSaved(res.rev);
    } catch (err) {
      if (err instanceof WebError && err.status === 401) {
        onUnauthorized(err.login, err.reason);
        return;
      }
      if (err instanceof WebError && (err.status === 409 || err.code === "artifact_outdated")) {
        setOutdated(true);
        setError(s.conflictReloadMsg);
      } else if (
        err instanceof WebError &&
        (err.code === "queries_need_agent" || err.reason === "queries_need_agent")
      ) {
        setError(s.queriesNeedAgentMsg);
      } else {
        setError(err instanceof WebError ? `${err.message} (${err.code})` : String(err));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Overlay label={s.layoutTitle}>
      <div className="wv-drawer" data-unsaved="">
        <div className="wv-drawer-head">
          <h2>{s.layoutTitle}</h2>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
            {s.close}
          </button>
        </div>

        <LayoutEditor
          spec={rawSpec}
          baseRev={baseRev}
          serviceVersion={serviceVersion}
          locale={locale}
          saving={saving}
          {...(error !== null ? { error } : {})}
          outdated={outdated}
          onSave={(update) => void handleSave(update)}
          onCancel={onClose}
          onReload={onOutdated}
        />
      </div>
    </Overlay>
  );
}
