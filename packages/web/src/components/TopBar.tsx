// Quiet single-row top bar with primary 0.6.0 viewer navigation and compact theme/language toggles.

import type { ThemeMode } from "@fluxvita/saveslot-ui";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import {
  artifactsPath,
  connectionsPath,
  type NavSection,
  pendingListPath,
  readsPath,
  slotsPath,
} from "../routes.ts";
import type { WebSession } from "../session.ts";
import { BrandMarkIcon, MoonIcon, SunIcon } from "./Icons.tsx";

export function TopBar({
  session,
  theme,
  locale,
  activeSection,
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
  const navItems: ReadonlyArray<{
    readonly section: Exclude<NavSection, undefined>;
    readonly label: string;
    readonly path: string;
    readonly count?: number;
  }> = [
    { section: "slots", label: s.navSlots, path: slotsPath() },
    {
      section: "pending",
      label: s.navPending,
      path: pendingListPath(),
      ...(pendingCount > 0 ? { count: pendingCount } : {}),
    },
    { section: "artifacts", label: s.navArtifacts, path: artifactsPath() },
    { section: "reads", label: s.navReads, path: readsPath() },
    { section: "connections", label: s.navConnections, path: connectionsPath() },
  ];

  return (
    <header className="wv-topbar">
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
              onClick={() => onNavigate(slotsPath())}
              title={s.appTitle}
            >
              {brand}
            </button>
          )}
        </div>

        {session !== undefined && (
          <nav className="wv-nav" aria-label={s.navAria}>
            {navItems.map((item) => {
              const isActive = activeSection === item.section;
              return (
                <button
                  key={item.section}
                  type="button"
                  className={`wv-nav-btn ${isActive ? "is-active" : ""}`}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => onNavigate(item.path)}
                >
                  <span>{item.label}</span>
                  {item.count !== undefined && (
                    <span className="wv-nav-badge num">{item.count}</span>
                  )}
                </button>
              );
            })}
          </nav>
        )}

        <div className="wv-topbar-actions">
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
            <>
              <button
                type="button"
                className="wv-user-pill"
                aria-label={s.shared.own.open(session.user.name)}
                title={s.shared.own.open(session.user.name)}
                onClick={onOwnName}
              >
                {session.user.name}
              </button>
              <button
                type="button"
                className="wv-btn wv-btn-sm wv-btn-ghost"
                disabled={signingOut}
                onClick={onSignOut}
              >
                {signingOut ? s.signingOut : s.signOut}
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
