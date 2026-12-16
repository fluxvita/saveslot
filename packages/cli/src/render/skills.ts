// `saveslot skill read` (06 §4.4): the official skills, as the service sends them. The command
// line cannot check them against what saveslot releases (it reaches only the client), so the
// service's text is shown as any text from it is, untrusted (06 §6.4); the wording around is ours.

import { TEXTS } from "../texts.ts";
import { type Line, t, untrusted, words } from "./text.ts";
import { arr, obj, type R } from "./values.ts";

export function skillsText(r: R): Line[] {
  if (Array.isArray(r["skills"])) {
    return [
      ...arr(r["skills"])
        .map(obj)
        .map((s) => [untrusted(`${String(s["id"] ?? "")}: ${String(s["description"] ?? "")}`)]),
      [words(TEXTS.skillNoneFits)],
    ];
  }
  const others = arr(r["files"])
    .map(String)
    .filter((f) => f !== r["file"]);
  return [
    t`${words(TEXTS.skillFile)} ${untrusted(`${String(r["id"] ?? "")} · ${String(r["file"] ?? "")}`)}`,
    ...String(r["text"] ?? "")
      .split("\n")
      .map((l) => [untrusted(l)]),
    ...(others.length > 0
      ? [t`${words(TEXTS.skillOtherFiles)} ${untrusted(others.join(", "))}`]
      : []),
  ];
}
