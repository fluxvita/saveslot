// Quiet single-row top bar with breadcrumb navigation and compact theme/language toggles.

import type { ThemeMode } from "../blocks/echarts-setup.ts";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import type { WebSession } from "../session.ts";
import { BrandMarkIcon, MoonIcon, SunIcon } from "./Icons.tsx";

export function TopBar({
  session,
  theme,
  locale,
  breadcrumbTitle,
  signingOut,
  onGoHome,
  onThemeChange,
  onLocaleChange,
  onSignOut,
}: {
  readonly session: WebSession | undefined;
  readonly theme: ThemeMode;
  readonly locale: ViewerLocale;
  readonly breadcrumbTitle?: string | undefined;
  readonly signingOut: boolean;
  readonly onGoHome: () => void;
  readonly onThemeChange: (mode: ThemeMode) => void;
  readonly onLocaleChange: (locale: ViewerLocale) => void;
  readonly onSignOut: () => void;
}) {
  const s = getStrings(locale);

  return (
    <header className="wv-topbar">
      <div className="wv-topbar-in">
        <div className="wv-brand-group">
          <button
            type="button"
            className="wv-brand-btn"
            onClick={onGoHome}
            title={breadcrumbTitle !== undefined ? s.backToList : s.appTitle}
          >
            <BrandMarkIcon className="wv-brand-mark" />
            <span>{s.appTitle}</span>
          </button>

          {breadcrumbTitle !== undefined && (
            <>
              <span className="wv-crumb-sep" aria-hidden="true">
                /
              </span>
              <span className="wv-crumb-title" title={breadcrumbTitle}>
                {breadcrumbTitle}
              </span>
            </>
          )}
        </div>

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
              <span className="wv-user-pill" title={session.user.name}>
                {session.user.name}
              </span>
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
