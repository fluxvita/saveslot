// A button and what it opens beside it: closed by Escape, and by a click anywhere else.

import { type ReactNode, useEffect, useRef, useState } from "react";

export function Popover({
  label,
  trigger,
  className = "wv-btn wv-btn-sm",
  children,
}: {
  readonly label: string;
  /** On the button; absent, its label. */
  readonly trigger?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && rootRef.current?.contains(e.target) !== true) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Before what else on the page closes by it.
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="wv-menu-anchor">
      <button
        ref={buttonRef}
        type="button"
        className={className}
        aria-expanded={open}
        aria-label={trigger === undefined ? undefined : label}
        title={trigger === undefined ? undefined : label}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger ?? label}
      </button>
      {open && (
        <fieldset className="wv-menu-popover" aria-label={label}>
          {children}
        </fieldset>
      )}
    </div>
  );
}
