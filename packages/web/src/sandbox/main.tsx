// The entry of the sandboxed page (`/s/`, docs/spec/12-artifacts/07-public-links.md «8. The
// sandboxed page, the relay page and the endpoints»). The browser gives the page no origin: it has
// no cookie and no storage, and even naming the storage fails. So this file and what it imports use
// none, and nothing of the viewer that has a session is imported here.

import type { ThemeMode } from "@fluxvita/saveslot-ui";
import { normalizeLocale } from "@fluxvita/saveslot-ui/i18n";
import { StrictMode, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { type Fragment, readFragment, relayAddress, sandboxAddress, shareOf } from "./address.ts";
import { sandboxStrings } from "./i18n.ts";
import { Said, SandboxPage } from "./SandboxPage.tsx";

const root = document.getElementById("root");
if (root === null) throw new Error("the sandboxed page has no #root");

const read = readFragment(window.location.hash);
const named = read.view === undefined ? undefined : shareOf(read.view);
/** What a new credential is asked for with: the link, or the share the credential names. */
const opened = named !== undefined ? { share: named } : read.opened;
const given: Fragment = { ...read, ...(opened !== undefined ? { opened } : {}) };
const kept = (chosen: Fragment["chosen"]) => ({
  ...(opened !== undefined ? { opened } : {}),
  ...(chosen !== undefined ? { chosen } : {}),
});
const keep = (chosen: Fragment["chosen"]) =>
  history.replaceState(null, "", sandboxAddress(kept(chosen)));
// The credential out of the address at once.
if (read.view !== undefined) keep(read.chosen);
// Another link opened in this tab changes the fragment alone, which loads nothing.
window.addEventListener("hashchange", () => window.location.reload());

const locale = normalizeLocale(navigator.language);
document.documentElement.lang = locale;

const dark = window.matchMedia("(prefers-color-scheme: dark)");
const themeNow = (): ThemeMode => (dark.matches ? "dark" : "light");
const onTheme = (heard: () => void) => {
  dark.addEventListener("change", heard);
  return () => dark.removeEventListener("change", heard);
};
const paint = () => document.documentElement.setAttribute("data-theme", themeNow());
paint();
dark.addEventListener("change", paint);

const toRelay = (chosen: Fragment["chosen"]) => window.location.replace(relayAddress(kept(chosen)));
// A share is opened with a credential only: the page was loaded again, and has none.
const alone = given.view === undefined && given.opened !== undefined && "share" in given.opened;
if (alone) toRelay(given.chosen);

function Page() {
  const theme = useSyncExternalStore(onTheme, themeNow);
  const s = sandboxStrings(locale);
  return (
    <div className="wv-shell">
      <main className="wv-main">
        <span className="wv-eng-tk is-tl" aria-hidden="true" />
        <span className="wv-eng-tk is-tr" aria-hidden="true" />
        {given.view === undefined && given.opened === undefined ? (
          <Said title={s.noLink}>
            <p>{s.noLinkWhat}</p>
          </Said>
        ) : alone ? (
          <Said title={s.loading} />
        ) : (
          <SandboxPage
            given={given}
            theme={theme}
            locale={locale}
            onChosen={keep}
            onRelay={toRelay}
          />
        )}
      </main>
    </div>
  );
}

createRoot(root).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
