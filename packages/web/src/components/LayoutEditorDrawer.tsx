// Display-only layout editor drawer (`PATCH /web/artifacts/{id}`).
// Only edits title, description, block order, width, block title/note, and hidden flag.
// Never sends patch operations on `/queries` or `/params`.

import type { Block as KnownBlock } from "@fluxvita/saveslot-artifact";
import { useMemo, useState } from "react";
import { isKnownBlock } from "../blocks/spec-guards.ts";
import { type WebClient, WebError } from "../client.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import {
  type BlockWidth,
  buildDisplayPatch,
  draftFromSpec,
  type SpecLayoutDraft,
} from "../layout-patch.ts";

const WIDTH_OPTIONS: readonly BlockWidth[] = ["full", "two_thirds", "half", "third"];

function extractEditableSpec(rawSpec: Record<string, unknown>): {
  title: string;
  description?: string | undefined;
  blocks: KnownBlock[];
} {
  const title = typeof rawSpec["title"] === "string" ? rawSpec["title"] : "";
  const description =
    typeof rawSpec["description"] === "string" ? rawSpec["description"] : undefined;
  const rawBlocks = Array.isArray(rawSpec["blocks"]) ? rawSpec["blocks"] : [];
  const blocks: KnownBlock[] = [];
  for (const b of rawBlocks) {
    if (isKnownBlock(b)) blocks.push(b);
  }
  return { title, description, blocks };
}

export function LayoutEditorDrawer({
  client,
  artifactId,
  baseRev,
  rawSpec,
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
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  readonly onSaved: (rev: number) => void;
  readonly onOutdated: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}) {
  const s = getStrings(locale);
  const original = useMemo(() => extractEditableSpec(rawSpec), [rawSpec]);
  const [draft, setDraft] = useState<SpecLayoutDraft>(() => draftFromSpec(original));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outdated, setOutdated] = useState(false);

  const patchOps = useMemo(() => buildDisplayPatch(original, draft), [original, draft]);

  const moveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.blocks.length) return;
    const next = [...draft.blocks];
    const [moved] = next.splice(index, 1);
    if (moved !== undefined) {
      next.splice(target, 0, moved);
      setDraft({ ...draft, blocks: next });
    }
  };

  const updateBlock = (
    index: number,
    updater: (b: SpecLayoutDraft["blocks"][number]) => SpecLayoutDraft["blocks"][number],
  ) => {
    setDraft({
      ...draft,
      blocks: draft.blocks.map((b, i) => (i === index ? updater(b) : b)),
    });
  };

  const handleSave = async () => {
    if (patchOps.length === 0) return;
    setSaving(true);
    setError(null);
    setOutdated(false);
    try {
      const trimmedNote = note.trim();
      const res = await client.updateArtifact(artifactId, {
        base_rev: baseRev,
        patch: patchOps,
        ...(trimmedNote !== "" ? { note: trimmedNote } : {}),
      });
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
    <div className="wv-overlay" role="dialog" aria-modal="true" aria-label={s.layoutTitle}>
      <div className="wv-drawer">
        <div className="wv-drawer-head">
          <h2>{s.layoutTitle}</h2>
          <button type="button" className="wv-btn wv-btn-sm" onClick={onClose}>
            {s.close}
          </button>
        </div>

        <div className="wv-drawer-body">
          <p className="wv-hint-text">{s.layoutHint}</p>

          {error !== null && (
            <div className="wv-banner wv-banner-bad" role="alert">
              <span>{error}</span>
              {outdated && (
                <button type="button" className="wv-btn wv-btn-sm" onClick={onOutdated}>
                  {s.reloadLatest}
                </button>
              )}
            </div>
          )}

          <div className="wv-field">
            <label htmlFor="wv-edit-title">{s.specTitleLabel}</label>
            <input
              id="wv-edit-title"
              type="text"
              className="wv-input"
              maxLength={80}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value.replace(/[\r\n]/g, "") })}
            />
          </div>

          <div className="wv-field">
            <label htmlFor="wv-edit-desc">{s.specDescLabel}</label>
            <textarea
              id="wv-edit-desc"
              className="wv-textarea"
              rows={2}
              maxLength={500}
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </div>

          <div className="wv-field">
            <div className="wv-field-heading">{s.blocksOrderHeading}</div>
            {draft.blocks.map((b, idx) => (
              <div key={b.id} className={`wv-layout-block-item ${b.hidden ? "is-hidden" : ""}`}>
                <div className="wv-layout-block-top">
                  <span className="wv-layout-block-id">
                    {b.id} ({b.type}) {b.hidden ? `· ${s.blockHiddenTag}` : ""}
                  </span>
                  <div className="wv-layout-block-controls">
                    <button
                      type="button"
                      className="wv-btn wv-btn-sm"
                      disabled={idx === 0}
                      onClick={() => moveBlock(idx, -1)}
                    >
                      {s.moveUp}
                    </button>
                    <button
                      type="button"
                      className="wv-btn wv-btn-sm"
                      disabled={idx === draft.blocks.length - 1}
                      onClick={() => moveBlock(idx, 1)}
                    >
                      {s.moveDown}
                    </button>
                    <button
                      type="button"
                      className="wv-btn wv-btn-sm"
                      onClick={() => updateBlock(idx, (cur) => ({ ...cur, hidden: !cur.hidden }))}
                    >
                      {b.hidden ? s.blockShow : s.blockHide}
                    </button>
                  </div>
                </div>

                <div className="wv-layout-row-grid">
                  <div className="wv-field">
                    <label htmlFor={`wv-blk-w-${b.id}`}>{s.blockWidthLabel}</label>
                    <select
                      id={`wv-blk-w-${b.id}`}
                      className="wv-select"
                      value={b.width}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (
                          val === "full" ||
                          val === "two_thirds" ||
                          val === "half" ||
                          val === "third"
                        ) {
                          updateBlock(idx, (cur) => ({ ...cur, width: val }));
                        }
                      }}
                    >
                      {WIDTH_OPTIONS.map((w) => (
                        <option key={w} value={w}>
                          {s.widthLabels[w]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="wv-field">
                    <label htmlFor={`wv-blk-t-${b.id}`}>{s.blockTitleLabel}</label>
                    <input
                      id={`wv-blk-t-${b.id}`}
                      type="text"
                      className="wv-input"
                      maxLength={60}
                      value={b.title}
                      onChange={(e) =>
                        updateBlock(idx, (cur) => ({ ...cur, title: e.target.value }))
                      }
                    />
                  </div>
                </div>

                <div className="wv-field">
                  <label htmlFor={`wv-blk-n-${b.id}`}>{s.blockNoteLabel}</label>
                  <input
                    id={`wv-blk-n-${b.id}`}
                    type="text"
                    className="wv-input"
                    maxLength={200}
                    value={b.note}
                    onChange={(e) => updateBlock(idx, (cur) => ({ ...cur, note: e.target.value }))}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="wv-field">
            <label htmlFor="wv-edit-note">{s.changeNoteLabel}</label>
            <input
              id="wv-edit-note"
              type="text"
              className="wv-input"
              maxLength={200}
              placeholder={s.changeNotePlaceholder}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>

        <div className="wv-drawer-foot">
          {patchOps.length === 0 && <span className="wv-rev-meta">{s.noLayoutChanges}</span>}
          <button type="button" className="wv-btn" disabled={saving} onClick={onClose}>
            {s.cancel}
          </button>
          <button
            type="button"
            className="wv-btn wv-btn-primary"
            disabled={saving || patchOps.length === 0 || draft.title.trim() === ""}
            onClick={() => void handleSave()}
          >
            {saving ? s.saving : s.save}
          </button>
        </div>
      </div>
    </div>
  );
}
