// Where a person goes: a rail at the left with the Artifacts first, as they are what the viewer is
// for, then the data behind them and what waits for a decision; what is seldom needed stands apart at
// its foot. On a narrow window, and before signing in, the same is a bar at the top.

import type { ArtifactSummary } from "@fluxvita/saveslot-contract";
import type { ThemeMode } from "@fluxvita/saveslot-ui";
import type { ReactNode } from "react";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import {
  artifactPath,
  artifactsPath,
  connectionsPath,
  type NavSection,
  pendingListPath,
  readsPath,
  slotsPath,
} from "../routes.ts";
import type { WebSession } from "../session.ts";
import {
  ActivityIcon,
  BrandMarkIcon,
  CheckIcon,
  LinkIcon,
  MoonIcon,
  PageDocIcon,
  SunIcon,
  TableIcon,
} from "./Icons.tsx";
import { PageLink } from "./PageLink.tsx";

/** How many Artifacts the rail names; the list has them all. */
const PAGES_IN_RAIL = 8;

export function TopBar({
  session,
  theme,
  locale,
  activeSection,
  rail = session !== undefined,
  pages = [],
  openPage,
  pendingCount,
  signingOut,
  onNavigate,
  onThemeChange,
  onLocaleChange,
  onSignOut,
  onOwnName,
}: {
  readonly session: WebSession | undefined;
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  readonly activeSection: NavSection;
  /** The Artifacts last changed, to go from one to another. */
  /** The bar stands at the side: also while who is signed in is being read, so that nothing jumps. */
  readonly rail?: boolean;
  readonly pages?: readonly ArtifactSummary[];
  /** The ID of the Artifact shown. */
  readonly openPage: string | undefined;
  readonly pendingCount: number;
  readonly signingOut: boolean;
  readonly onNavigate: (path: string) => void;
  readonly onThemeChange: (mode: ThemeMode) => void;
  readonly onLocaleChange: (locale: ViewerLocale) => void;
  readonly onSignOut: () => void;
  /** Opens the dialog of one's own name (server mode). */
  readonly onOwnName: () => void;
}) {
  const s = getStrings(locale);
  const brand = (
    <>
      <BrandMarkIcon className="wv-brand-mark" />
      <span>{s.appTitle}</span>
    </>
  );
  const link = (
    section: Exclude<NavSection, undefined>,
    label: string,
    path: string,
    icon: ReactNode,
    count = 0,
  ) => {
    // An Artifact named below is what is open, and not the list.
    const active =
      activeSection === section &&
      !(section === "artifacts" && pages.slice(0, PAGES_IN_RAIL).some((p) => p.id === openPage));
    return (
      <PageLink
        className={`wv-nav-btn ${active ? "is-active" : ""}`}
        current={active}
        href={path}
        onOpen={() => onNavigate(path)}
      >
        {icon}
        <span>{label}</span>
        {count > 0 && <span className="wv-nav-badge num">{count}</span>}
      </PageLink>
    );
  };

  return (
    <header className={`wv-topbar ${rail ? "wv-rail" : ""}`}>
      <div className="wv-topbar-in">
        <div className="wv-brand-group">
          {session?.home_url ? (
            <a className="wv-brand-btn" href={session.home_url} title={s.workbench}>
              {brand}
            </a>
          ) : (
            <button
              type="button"
              className="wv-brand-btn"
              onClick={() => onNavigate(artifactsPath())}
              title={s.appTitle}
            >
              {brand}
            </button>
          )}
        </div>

        {session !== undefined && (
          <nav className="wv-nav" aria-label={s.navAria}>
            {link("artifacts", s.navArtifacts, artifactsPath(), <PageDocIcon />)}
            {pages.length > 0 && (
              <div className="wv-nav-pages">
                {pages.slice(0, PAGES_IN_RAIL).map((p) => (
                  <PageLink
                    key={p.id}
                    className={`wv-nav-page ${p.id === openPage ? "is-active" : ""}`}
                    current={p.id === openPage}
                    title={p.title}
                    href={artifactPath(p.id)}
                    onOpen={() => onNavigate(artifactPath(p.id))}
                  >
                    {p.title}
                  </PageLink>
                ))}
              </div>
            )}
            {link("slots", s.navSlots, slotsPath(), <TableIcon />)}
            {link("pending", s.navPending, pendingListPath(), <CheckIcon />, pendingCount)}
            <span className="wv-nav-gap" />
            {link("connections", s.navConnections, connectionsPath(), <LinkIcon />)}
            {link("reads", s.navReads, readsPath(), <ActivityIcon />)}
          </nav>
        )}

        <div className="wv-topbar-actions">
          {session?.mode === "server" && (
            <button
              type="button"
              className="wv-user-pill"
              aria-label={s.shared.own.open(session.user.name)}
              title={s.shared.own.open(session.user.name)}
              onClick={onOwnName}
            >
              {session.user.name}
            </button>
          )}
          <button
            type="button"
            className="wv-icon-btn"
            aria-label={s.toggleTheme}
            title={theme === "dark" ? s.themeLight : s.themeDark}
            onClick={() => onThemeChange(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          </button>
          <button
            type="button"
            className="wv-icon-btn wv-lang-btn"
            aria-label={s.toggleLanguage}
            title={s.toggleLanguage}
            onClick={() => onLocaleChange(locale === "en" ? "zh-CN" : "en")}
          >
            {locale === "en" ? "中" : "EN"}
          </button>
          {session?.help_url !== undefined && session.help_url !== "" && (
            <a
              className="wv-btn wv-btn-sm wv-btn-ghost"
              href={session.help_url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {s.help}
            </a>
          )}
          {session?.mode === "server" && (
            <button
              type="button"
              className="wv-btn wv-btn-sm wv-btn-ghost"
              disabled={signingOut}
              onClick={onSignOut}
            >
              {signingOut ? s.signingOut : s.signOut}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
