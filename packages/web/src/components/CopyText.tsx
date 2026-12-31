// A button that copies a text, and gives it to copy by hand where the browser does not allow that.

import { useState } from "react";
import type { SharedStrings } from "../i18n-shared.ts";

export function CopyText({
  text,
  small = false,
  t,
  children,
}: {
  readonly text: string | undefined;
  readonly small?: boolean;
  readonly t: Pick<SharedStrings, "copied" | "copyByHand">;
  /** The button's words. */
  readonly children: string;
}) {
  /** The text that was copied, or could not be: another one was neither. */
  const [done, setDone] = useState<{ text: string; ok: boolean }>();
  const of = done?.text === text ? done : undefined;
  const copy = async () => {
    if (text === undefined) return;
    try {
      await navigator.clipboard.writeText(text);
      setDone({ text, ok: true });
    } catch {
      // Not allowed, or not over HTTPS: given to copy by hand.
      setDone({ text, ok: false });
    }
  };
  return (
    <>
      <button
        type="button"
        className={`wv-btn ${small ? "wv-btn-sm" : ""}`}
        disabled={text === undefined}
        onClick={() => void copy()}
      >
        <span aria-live="polite">{of?.ok ? t.copied : children}</span>
      </button>
      {of?.ok === false && (
        <label className="wv-field wv-share-link">
          <span>{t.copyByHand}</span>
          <input
            className="wv-input"
            readOnly
            value={of.text}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
    </>
  );
}
