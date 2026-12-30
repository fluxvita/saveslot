// The address `/artifacts/{id}#share`, which opens the sharing dialog and does nothing else
// (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own Artifact»).

import { useEffect } from "react";

/** Whatever else the fragment says is not looked at: it fills in nothing. */
export const asksToShare = (hash: string): boolean => hash.slice(1).split("&").includes("share");

/** Calls `open` when the page is opened at that address, and when the address becomes it. */
export function useShareHash(on: boolean, open: () => void) {
  useEffect(() => {
    if (!on) return;
    const look = () => {
      if (asksToShare(window.location.hash)) open();
    };
    look();
    window.addEventListener("hashchange", look);
    return () => window.removeEventListener("hashchange", look);
  }, [on, open]);
}

/** Once it is closed: the page loaded again does not open it. The display choices stay. */
export function dropShareHash() {
  const { pathname, search, hash } = window.location;
  if (!asksToShare(hash)) return;
  const rest = hash
    .slice(1)
    .split("&")
    .filter((x) => x !== "share");
  window.history.replaceState(
    null,
    "",
    `${pathname}${search}${rest.length > 0 ? `#${rest.join("&")}` : ""}`,
  );
}
