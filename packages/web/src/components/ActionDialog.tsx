// A dialog that asks once before a step of management (docs/spec/13-web-viewer/05-browsing.md §11):
// what is about to happen, its button, and the refusal when there is one.

import { type ReactNode, useState } from "react";
import { answered } from "../asked.ts";
import { WebError } from "../client.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { formatError } from "../pending-helpers.ts";
import { Overlay } from "./Overlay.tsx";
import { Words } from "./Words.tsx";

export function ActionDialog({
  title,
  confirm,
  className,
  danger = false,
  ready = true,
  run,
  refusal,
  noAnswer,
  note,
  locale,
  onClose,
  onUnauthorized,
  children,
}: {
  readonly title: string;
  /** The button's words. */
  readonly confirm: string;
  /** Optional modifier class on the modal shell. */
  readonly className?: string;
  /** What it does cannot be undone. */
  readonly danger?: boolean;
  /** Whether there is something to send. */
  readonly ready?: boolean;
  /** Sends it, and closes the dialog when it is done. */
  readonly run: () => Promise<void>;
  /** The words for a refusal the person can do something about; any other is shown as it came. */
  readonly refusal?: ((e: WebError) => string | undefined) | undefined;
  /** The words for no answer, when it may have been received all the same. */
  readonly noAnswer?: string;
  /** What has to be read before the button is pressed: above it, and never scrolled away. */
  readonly note?: string;
  readonly locale: ViewerLocale;
  readonly onClose: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  readonly children: ReactNode;
}) {
  const s = getStrings(locale);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Not while it is being sent: what came of it would not be seen.
  const close = () => {
    if (!sending) onClose();
  };
  const send = async () => {
    setSending(true);
    setError(null);
    try {
      await run();
    } catch (e) {
      if (e instanceof WebError && e.status === 401) {
        // The page may stay, for what was typed here not to be lost: to be sent again then.
        setSending(false);
        onUnauthorized(e.login, e.reason);
        return;
      }
      const words = e instanceof WebError && answered(e) ? refusal?.(e) : noAnswer;
      setError(words ?? formatError(e));
      setSending(false);
    }
  };
  return (
    <Overlay label={title} centered onEscape={close}>
      <form
        className={className ? `wv-modal ${className}` : "wv-modal"}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !sending) void send();
        }}
      >
        <div className="wv-drawer-head">
          <h2>{title}</h2>
        </div>
        <div className="wv-drawer-body">
          {children}
          {error !== null && (
            <div className="wv-banner wv-banner-bad" role="alert">
              <span>
                <Words text={error} />
              </span>
            </div>
          )}
        </div>
        {note !== undefined && <p className="wv-ask-note">{note}</p>}
        <div className="wv-drawer-foot">
          <button type="button" className="wv-btn" disabled={sending} onClick={close}>
            {s.cancel}
          </button>
          <button
            type="submit"
            className={`wv-btn ${danger ? "wv-btn-danger-solid" : "wv-btn-primary"}`}
            disabled={sending || !ready}
          >
            {sending ? s.manageSending : confirm}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
