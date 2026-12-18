// The layout editor (13-web-viewer «What it does»): the display part of a Spec only, its title,
// description, block order, widths, block titles and notes and hidden flags; never the queries or
// the parameters. It emits the `artifact.update` to send (a JSON Patch, or the whole Spec when a
// patch would pass 50 operations); the host submits it and tells it how that went.

import type { ArtifactPatchOp, ArtifactSpec } from "@fluxvita/saveslot-contract";
import { useId, useMemo, useState } from "react";
import { getStrings, normalizeLocale, type ViewerLocale } from "./i18n.ts";
import {
  type BlockWidth,
  buildLayoutUpdate,
  draftFromSpec,
  extractEditableSpec,
  type SpecLayoutDraft,
} from "./layout-patch.ts";

const WIDTH_OPTIONS: readonly BlockWidth[] = ["full", "two_thirds", "half", "third"];

/** What the editor asks the host to send: `artifact.update`'s body. */
export type LayoutUpdate =
  | { base_rev: string; patch: ArtifactPatchOp[]; note?: string }
  | { base_rev: string; spec: ArtifactSpec; note?: string };

export function LayoutEditor({
  spec: rawSpec,
  baseRev,
  locale: given,
  saving,
  error,
  outdated,
  onSave,
  onCancel,
  onReload,
}: {
  /** The Spec as the Artifact holds it, and its revision token. */
  readonly spec: Record<string, unknown>;
  readonly baseRev: string;
  readonly locale: ViewerLocale;
  /** The host is sending the update: the buttons are disabled. */
  readonly saving: boolean;
  /** Why the last update was refused, as the host words it. */
  readonly error?: string;
  /** The last update was refused as outdated: a button to reload the latest is shown. */
  readonly outdated?: boolean;
  readonly onSave: (update: LayoutUpdate) => void;
  readonly onCancel: () => void;
  readonly onReload: () => void;
}) {
  // A locale the components do not have (a host's mistake) is English.
  const locale = normalizeLocale(given);
  const s = getStrings(locale);
  // Fields are named by their place, never by a block ID the Spec wrote (no user content in `id`).
  const baseId = useId();
  const original = useMemo(() => extractEditableSpec(rawSpec), [rawSpec]);
  const [draft, setDraft] = useState<SpecLayoutDraft>(() => draftFromSpec(original));
  const [note, setNote] = useState("");

  const updatePayload = useMemo(
    () => buildLayoutUpdate(rawSpec, original, draft),
    [rawSpec, original, draft],
  );
  const hasChanges = updatePayload.kind !== "none";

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

  const handleSave = () => {
    if (updatePayload.kind === "none") return;
    const trimmedNote = note.trim();
    onSave({
      base_rev: baseRev,
      ...(updatePayload.kind === "patch"
        ? { patch: updatePayload.patch }
        : { spec: updatePayload.spec }),
      ...(trimmedNote !== "" ? { note: trimmedNote } : {}),
    });
  };

  return (
    <>
      <div className="wv-drawer-body">
        <p className="wv-hint-text">{s.layoutHint}</p>

        {error !== undefined && (
          <div className="wv-banner wv-banner-bad" role="alert">
            <span>{error}</span>
            {outdated === true && (
              <button type="button" className="wv-btn wv-btn-sm" onClick={onReload}>
                {s.reloadLatest}
              </button>
            )}
          </div>
        )}

        <div className="wv-field">
          <label htmlFor={`${baseId}-title`}>{s.specTitleLabel}</label>
          <input
            id={`${baseId}-title`}
            type="text"
            className="wv-input"
            maxLength={80}
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value.replace(/[\r\n]/g, "") })}
          />
        </div>

        <div className="wv-field">
          <label htmlFor={`${baseId}-desc`}>{s.specDescLabel}</label>
          <textarea
            id={`${baseId}-desc`}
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
                  <label htmlFor={`${baseId}-w${idx}`}>{s.blockWidthLabel}</label>
                  <select
                    id={`${baseId}-w${idx}`}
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
                  <label htmlFor={`${baseId}-t${idx}`}>{s.blockTitleLabel}</label>
                  <input
                    id={`${baseId}-t${idx}`}
                    type="text"
                    className="wv-input"
                    maxLength={60}
                    value={b.title}
                    onChange={(e) => updateBlock(idx, (cur) => ({ ...cur, title: e.target.value }))}
                  />
                </div>
              </div>

              <div className="wv-field">
                <label htmlFor={`${baseId}-n${idx}`}>{s.blockNoteLabel}</label>
                <input
                  id={`${baseId}-n${idx}`}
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
          <label htmlFor={`${baseId}-note`}>{s.changeNoteLabel}</label>
          <input
            id={`${baseId}-note`}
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
        {!hasChanges && <span className="wv-rev-meta">{s.noLayoutChanges}</span>}
        <button type="button" className="wv-btn" disabled={saving} onClick={onCancel}>
          {s.cancel}
        </button>
        <button
          type="button"
          className="wv-btn wv-btn-primary"
          disabled={saving || !hasChanges || draft.title.trim() === ""}
          onClick={handleSave}
        >
          {saving ? s.saving : s.save}
        </button>
      </div>
    </>
  );
}
