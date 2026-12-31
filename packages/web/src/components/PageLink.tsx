// A link to another page of the viewer: a real address, so that it opens in a new tab as any link
// does; a plain click stays in the application.

import type { MouseEvent, ReactNode } from "react";

/** Whether a click asks for the browser's own handling (a new tab, a new window, a download). */
export const isPlainClick = (e: MouseEvent): boolean =>
  !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) && e.button === 0;

export function PageLink({
  href,
  onOpen,
  className,
  title,
  current,
  children,
}: {
  readonly href: string;
  readonly onOpen: () => void;
  readonly className?: string | undefined;
  readonly title?: string | undefined;
  readonly current?: boolean | undefined;
  readonly children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={className}
      title={title}
      aria-current={current === true ? "page" : undefined}
      onClick={(e) => {
        if (!isPlainClick(e)) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {children}
    </a>
  );
}
