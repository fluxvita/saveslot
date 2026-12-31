// A button that copies a text, and gives it to copy by hand where the browser does not allow that.

import { type ReactNode, useState } from "react";
import type { SharedStrings } from "../i18n-shared.ts";

export function CopyText({
  text,
  small = false,
  primary = false,
  icon,
  t,
  children,
}: {
  readonly text: string | undefined;
  readonly small?: boolean;
  readonly primary?: boolean;
  readonly icon?: ReactNode;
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
  const cls = ["wv-btn", primary ? "wv-btn-primary" : "", small ? "wv-btn-sm" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <button
        type="button"
        className={cls}
        disabled={text === undefined}
        onClick={() => void copy()}
      >
        {icon}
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
