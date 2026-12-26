import { useEffect } from "react";
import type { ViewerLocale } from "./i18n.ts";
import { viewerTitle } from "./viewer-title-format.ts";

export function useViewerTitle(locale: ViewerLocale, name: string | null) {
  useEffect(() => {
    if (name !== null) document.title = viewerTitle(locale, name);
  }, [locale, name]);
}
