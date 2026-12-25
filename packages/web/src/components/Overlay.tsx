// What a drawer or a dialog over the page is built on: the browser's own modal `<dialog>`. While it
// is open the page behind cannot be reached with the keyboard or a screen reader, the focus starts
// inside and goes back to what opened it when it closes, and one over another works the same way.

import { type ReactNode, useLayoutEffect, useRef } from "react";

export function Overlay({
  label,
  centered = false,
  onEscape,
  onBackdrop,
  children,
}: {
  readonly label: string;
  /** In the middle of the page (a dialog); else at its side (a drawer). */
  readonly centered?: boolean;
  /** Escape pressed. Absent: it does nothing, for a drawer that holds an edit. */
  readonly onEscape?: () => void;
  /** The page around it clicked. Absent: it does nothing. */
  readonly onBackdrop?: () => void;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // A layout effect, so that it is closed while it is still in the page: the browser gives the
  // focus back then, and not when an open dialog is taken out.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    // What this one is over cannot be reached either: in WebKit, Tab still stops on a dialog below.
    const below = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]:not([inert])")];
    for (const d of below) d.inert = true;
    dialog.showModal();
    return () => {
      // First, as the focus goes back into it.
      for (const d of below) d.inert = false;
      dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`wv-overlay ${centered ? "wv-overlay-center" : ""}`}
      aria-label={label}
      onClick={(e) => {
        if (e.target === e.currentTarget) onBackdrop?.();
      }}
      // React decides whether it is open, not the browser. The key is stopped too, as a browser lets
      // a page stop only the first `cancel`, and as an overlay that this one is over would hear it.
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onEscape?.();
      }}
      // Escape with the focus on nothing (the button that had it is gone), or a phone's way back.
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onEscape?.();
      }}
      // Closed by the browser all the same: with the focus on nothing the key does not come through
      // here, and a page may stop `cancel` only once.
      onClose={(e) => {
        const dialog = e.currentTarget;
        if (e.target !== dialog || !dialog.isConnected || dialog.open) return;
        if (onEscape !== undefined) onEscape();
        else dialog.showModal();
      }}
    >
      {children}
    </dialog>
  );
}
