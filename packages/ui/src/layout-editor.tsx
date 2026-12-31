// The layout editor (13-web-viewer «What it does»): the display part of a Spec only, its title,
// description, block order, widths, block titles and notes and hidden flags; never the queries or
// the parameters. It emits the `artifact.update` to send, always a JSON Patch, never the whole Spec:
// an edit that would pass 50 operations is not sent, and the person is asked to save it in parts.
// The host submits it and tells it how that went. It edits only against a service of the same
// minor version as the components; against any other it is read-only and asks for an upgrade.

import type { ArtifactPatchOp } from "@fluxvita/saveslot-contract";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getStrings, normalizeLocale, type ViewerLocale } from "./i18n.ts";
import {
  type BlockWidth,
  buildLayoutUpdate,
  draftFromSpec,
  extractEditableSpec,
  type SpecLayoutDraft,
  saveBlockedBy,
} from "./layout-patch.ts";
import { editsAgainst, UI_VERSION } from "./version.ts";

const WIDTH_OPTIONS: readonly BlockWidth[] = ["full", "two_thirds", "half", "third"];

/** What the editor asks the host to send: `artifact.update`'s body, with a patch. */
export interface LayoutUpdate {
  base_rev: string;
  patch: ArtifactPatchOp[];
  note?: string;
}

export function LayoutEditor({
  spec: rawSpec,
  baseRev,
  serviceVersion,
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
  /**
   * The service's version (`/ready`'s `version`; the web viewer's session gives it): the editor
   * edits only when it is the components' minor version.
   */
  readonly serviceVersion: string;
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
  const readOnly = !editsAgainst(serviceVersion);

  const updatePayload = useMemo(() => buildLayoutUpdate(original, draft), [original, draft]);
  const blocked = saveBlockedBy(original, draft, updatePayload, { readOnly, saving });
  // A member written with a value the editor cannot read keeps its control disabled.
  const locked = (b: number, k: "width" | "title" | "note" | "hidden") =>
    readOnly || original.blocks[b]?.unreadable.includes(k) === true;

  // A card moved to an end disables the button pressed, and a browser takes the focus off it: it goes
  // to the card's other move button. After the render, as that one may have been disabled till then.
  const pressed = useRef<HTMLButtonElement | undefined>(undefined);
  useLayoutEffect(() => {
    const button = pressed.current;
    pressed.current = undefined;
    if (button?.disabled)
      button.parentElement?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
  });

  const moveBlock = (index: number, delta: -1 | 1, button: HTMLButtonElement) => {
    const target = index + delta;
    if (target < 0 || target >= draft.blocks.length) return;
    const next = [...draft.blocks];
    const [moved] = next.splice(index, 1);
    if (moved !== undefined) {
      next.splice(target, 0, moved);
      // Not when a click left the focus elsewhere, as in Safari.
      if (button.matches(":focus")) pressed.current = button;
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
    if (blocked !== undefined || updatePayload.kind !== "patch") return;
    const trimmedNote = note.trim();
    onSave({
      base_rev: baseRev,
      patch: updatePayload.patch,
      ...(trimmedNote !== "" ? { note: trimmedNote } : {}),
    });
  };

  return (
    <>
      <div className="wv-drawer-body">
        <p className="wv-hint-text">{s.layoutHint}</p>

        {readOnly && (
          <div className="wv-banner wv-banner-neutral" role="status">
            <span>{s.layoutReadOnly(UI_VERSION, serviceVersion)}</span>
          </div>
        )}

        {blocked === "too_many" && (
          <div className="wv-banner wv-banner-neutral" role="status">
            <span>{s.tooManyLayoutChanges}</span>
          </div>
        )}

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
            disabled={readOnly || original.unreadable.includes("title")}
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
            disabled={readOnly || original.unreadable.includes("description")}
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
                    disabled={readOnly || idx === 0}
                    onClick={(e) => moveBlock(idx, -1, e.currentTarget)}
                  >
                    {s.moveUp}
                  </button>
                  <button
                    type="button"
                    className="wv-btn wv-btn-sm"
                    disabled={readOnly || idx === draft.blocks.length - 1}
                    onClick={(e) => moveBlock(idx, 1, e.currentTarget)}
                  >
                    {s.moveDown}
                  </button>
                  <button
                    type="button"
                    className="wv-btn wv-btn-sm"
                    disabled={locked(idx, "hidden")}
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
                    disabled={locked(idx, "width")}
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
                    disabled={locked(idx, "title")}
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
                  disabled={locked(idx, "note")}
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
            disabled={readOnly}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </div>

      <div className="wv-drawer-foot">
        {blocked === "no_changes" && <span className="wv-rev-meta">{s.noLayoutChanges}</span>}
        <button type="button" className="wv-btn" disabled={saving} onClick={onCancel}>
          {s.cancel}
        </button>
        <button
          type="button"
          className="wv-btn wv-btn-primary"
          disabled={blocked !== undefined}
          onClick={handleSave}
        >
          {saving ? s.saving : s.save}
        </button>
      </div>
    </>
  );
}
