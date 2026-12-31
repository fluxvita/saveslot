// Where a page is: links to the pages above it, and its own name.

import { getStrings, type ViewerLocale } from "../i18n.ts";
import { PageLink } from "./PageLink.tsx";

export interface Crumb {
  readonly label: string;
  readonly href: string;
  readonly onOpen: () => void;
}

export function Breadcrumb({
  above,
  current,
  locale,
}: {
  readonly above: readonly Crumb[];
  /** Absent: the page's own name follows as its heading. */
  readonly current?: string;
  readonly locale: ViewerLocale;
}) {
  return (
    <nav className="wv-breadcrumb" aria-label={getStrings(locale).browse.breadcrumb}>
      {above.map((c) => (
        <span key={c.href} className="wv-crumb">
          <PageLink className="wv-crumb-link" href={c.href} onOpen={c.onOpen}>
            {c.label}
          </PageLink>
          <span className="wv-crumb-sep" aria-hidden="true">
            /
          </span>
        </span>
      ))}
      {current !== undefined && (
        <span className="wv-crumb-current" aria-current="page" title={current}>
          {current}
        </span>
      )}
    </nav>
  );
}
