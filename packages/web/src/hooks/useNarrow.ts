import { useSyncExternalStore } from "react";

/** Where viewer.css turns to one column. */
const NARROW = "(max-width: 640px)";
/** Where a list and one of its records fit beside each other. */
const ROOMY = "(min-width: 1024px)";

const media = (query: string): MediaQueryList | undefined =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(query)
    : undefined;

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const q = media(query);
      q?.addEventListener("change", changed);
      return () => q?.removeEventListener("change", changed);
    },
    () => media(query)?.matches ?? false,
    () => false,
  );
}

/** Whether the page is as narrow as a phone's. */
export const useNarrow = (): boolean => useMedia(NARROW);

/** Whether a record can open beside the list it is in. */
export const useRoomy = (): boolean => useMedia(ROOMY);
