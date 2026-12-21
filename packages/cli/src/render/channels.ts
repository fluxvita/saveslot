// The text of `saveslot channel list` and `saveslot channel tables` (06-cli §4.7: the same text as
// MCP `channel_list` and `channel_tables`, 05-surfaces §6): the list, one channel a line; or a
// channel's tables, each with what its link takes (or its target, when the service gives no link),
// time, structure version, its fields, and the linked tables that already point to it. Everything
// the provider gives is untrusted, its names and moments too, its field types excepted (the
// contract's codes), and so is a provider's name other than the deployment's own.

import { FIELD_TYPES } from "@fluxvita/saveslot-client";
import { code, join, type Line, num, type Part, t, untrusted } from "./text.ts";
import { arr, obj, type R, tableOf } from "./values.ts";

const TYPES: ReadonlySet<string> = new Set<string>(FIELD_TYPES);

/** The provider of linked tables the service gives its channels by (05 §6 `channel_tables`). */
const PROVIDERS: ReadonlySet<string> = new Set(["channels"]);

const text = (x: unknown): Part => untrusted(String(x ?? ""));

/** The channels, or one channel's tables, as the result holds one or the other. */
export function channelsText(r: R): Line[] {
  if (Array.isArray(r["channels"])) {
    const list = arr(r["channels"]).map(obj);
    if (list.length === 0) return [t`No channels.`];
    return [
      list.length === 1 ? t`1 channel` : t`${num(list.length)} channels`,
      ...list.map((c) => {
        const state =
          c["connected"] === true
            ? t`connected${c["last_sync"] !== undefined ? t` · last sync ${text(c["last_sync"])}` : []}${c["failing"] === true ? t` · its last sync failed` : []}`
            : t`not connected${c["connect_at"] !== undefined ? t` · the user connects it at ${text(c["connect_at"])}` : []}`;
        const tables = arr(c["tables"]);
        return t`${text(c["channel"])} ${text(c["name"])} · ${state}${
          tables.length > 0
            ? t` · tables: ${join(
                tables.map((x) => [text(x)]),
                t`, `,
              )}`
            : []
        }`;
      }),
    ];
  }
  const tables = arr(r["tables"]).map(obj);
  const out: Line[] = [
    t`Channel ${text(r["channel"])} · ${tables.length === 1 ? t`1 table` : t`${num(tables.length)} tables`}`,
  ];
  for (const tb of tables) {
    const time = obj(tb["time"]);
    const when =
      time["type"] === "event" ? t`event table on ${text(time["field"])}` : t`no time field`;
    // The two things a draft's linked table puts in its link, as MCP `channel_tables` writes them:
    // one line and no JSON, so that no mark stands inside quotes to be copied with the target.
    const link = obj(tb["link"] ?? {});
    const where =
      link["provider"] !== undefined
        ? t`link: provider ${code(String(link["provider"]), PROVIDERS)}, target ${text(link["target"] ?? tb["target"])}`
        : t`target ${text(tb["target"])}`;
    out.push(
      t`${text(tb["table"])} · ${where} · ${when} · structure version ${text(tb["structure_version"])}`,
    );
    for (const f of arr(tb["fields"])) {
      const fd = obj(f);
      const unit = fd["unit"] !== undefined ? t` ${text(fd["unit"])}` : [];
      const values = arr(fd["values"]);
      const oneOf =
        values.length > 0
          ? t` · one of ${join(
              values.map((v) => [text(v)]),
              t`, `,
            )}`
          : [];
      // The provider's names of the field for people, as MCP `channel_tables` gives them (05 §6).
      const aliases = arr(fd["aliases"]);
      const called =
        aliases.length > 0
          ? t` · aliases: ${join(
              aliases.map((v) => [text(v)]),
              t`, `,
            )}`
          : [];
      out.push(
        t`  ${text(fd["name"])}  ${code(String(fd["type"] ?? ""), TYPES)}${unit}  ${text(fd["description"])}${called}${oneOf}`,
      );
    }
    for (const x of arr(tb["registered"])) {
      const g = obj(x);
      const linked = tableOf(`${String(g["slot"] ?? "")}.${String(g["table"] ?? "")}`);
      out.push(
        g["newer"] === true
          ? t`  already linked as ${linked} at structure version ${text(g["structure_version"])}; the channel's is newer: to take it, write "refresh": true in its link and submit the document with saveslot slot change`
          : t`  already linked as ${linked}`,
      );
    }
  }
  return out;
}
