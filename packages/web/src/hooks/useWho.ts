// Who did something, as the page says it (docs/spec/13-web-viewer/05-browsing.md «Who did it»): the
// person who looks is "you", by their ID; anyone else goes by the name the service gives.

import type { Actor } from "@fluxvita/saveslot-contract";
import { createContext, useContext } from "react";
import { getStrings, type ViewerLocale } from "../i18n.ts";

/** The ID of the user signed in; undefined, nobody is. */
export const Me = createContext<string | undefined>(undefined);

/** `within`: inside a sentence. */
export type Who = (actor: Omit<Actor, "state">, within?: "within") => string;

export function useWho(locale: ViewerLocale): Who {
  const me = useContext(Me);
  const s = getStrings(locale);
  return (actor, within) => {
    if (actor.kind !== "user" || actor.id !== me) return actor.name;
    return within === undefined ? s.you : s.youWithin;
  };
}
