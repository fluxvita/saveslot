// The server's `instructions` (05-surfaces «The server's `instructions`», «Protocol and
// transport»): the opening, the glossary, the routing table and the numbered rules, chosen by the
// credential's tools and range, then the slots it can see, by name and table count. Given in the result of `initialize` (2025-11-25) and of `server/discover` (2026-07-28).
//
// The slot names are the only user content in it (05 §5 «The names of slots, tables and fields are restricted values»): a slot
// the user's session created goes in as a name part, checked against the name shape like any name
// in a result, never as a string put together by hand; one a connection instance created goes in
// inside the boundary (05 §9 «Slot list» 2), its name chosen by an agent that may have been put up
// to it. The lines before the list say what the tags hold. No table name, description, alias or
// row goes in.

import { routingParagraph } from "@fluxvita/saveslot-contract";
import type { ListedSlot } from "@fluxvita/saveslot-service";
import type { ToolName } from "./names.ts";
import { type Line, name, num, renderWithin, t, untrusted } from "./text.ts";
import { compose, INSTRUCTIONS, shown, type Text } from "./texts.ts";

/**
 * The slot list at most, its lead included, in code points (05 §9 «The slot list» 3): what the
 * longest `instructions` without it, under every combination of scopes and either range, leaves
 * of 4,096; at least 400. prompts.test.ts works it out and checks it is this.
 */
export const SLOT_LIST_MAX = 400;

/** A slot name longer than this is not listed, and counts as not listed (05 §9 «Slot list» 3). */
const NAME_MAX = 32;

const length = (s: string) => Array.from(s).length;

/** One slot's line: its name (inside the boundary unless the user created it), and its tables. */
const slotLine = (s: ListedSlot): Line => {
  const n = s.byUser ? name(s.name) : untrusted(s.name);
  return s.tables === 1 ? t`${n}: ${num(1)} table` : t`${n}: ${num(s.tables)} tables`;
};

/** The line that ends a list that could not hold every slot. */
const notListedLine = (n: number): Line =>
  n === 1
    ? t`${num(1)} more slot is not listed; see it with slot_list.`
    : t`${num(n)} more slots are not listed; see them with slot_list.`;

/**
 * The slot list (05 §9 «Slot list»): the lead, then a line per slot (the user's own first, then
 * those a connection created, each in name order), within
 * SLOT_LIST_MAX code points; the slots past it, and those with a name longer than NAME_MAX, are
 * counted in a last line. With no slot to see, the sentence for the credential instead.
 */
export function slotList(
  slots: readonly ListedSlot[],
  o: { readonly scoped: boolean; readonly schema: boolean },
): string {
  if (slots.length === 0) {
    const n = INSTRUCTIONS.noSlots;
    return o.scoped ? n.scoped : o.schema ? n.schema : n.noSchema;
  }
  // The user's own slots first, then those a connection created, each in name order: what does
  // not fit is left out from the end, so slots a connection created cannot push out the user's.
  const sorted = [...slots].sort((a, b) =>
    a.byUser !== b.byUser ? (a.byUser ? -1 : 1) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const listable = sorted.filter((s) => length(s.name) <= NAME_MAX);
  const lines: Line[] = [];
  // Room is kept for the last line whenever a slot may be left out: as long as the count could be.
  const room = (left: number) =>
    left > 0 ? length(renderWithin([notListedLine(slots.length)])) + 1 : 0;
  let used = length(INSTRUCTIONS.slotsLead);
  for (const s of listable) {
    const line = renderWithin([slotLine(s)]);
    // The slots that would still be left out once this one is listed.
    const after = slots.length - lines.length - 1;
    if (used + 1 + length(line) + room(after) > SLOT_LIST_MAX) break;
    lines.push(slotLine(s));
    used += 1 + length(line);
  }
  const notListed = slots.length - lines.length;
  if (notListed > 0) lines.push(notListedLine(notListed));
  return `${INSTRUCTIONS.slotsLead}\n${renderWithin(lines)}`;
}

/** The most `instructions` may be, slot list included (05 §9). */
export const INSTRUCTIONS_MAX = 4096;

/**
 * The paragraphs before the slot list, for a credential with these tools and range (05 §9): while
 * the rest would leave the list less than `listAtLeast` (the list's cap by default, the most it can
 * take; the list itself in `instructionsFor`; 0 to see them whole), Live boards in its short line,
 * then the routing table's last entries left out.
 */
export function instructionsHead(
  tools: ReadonlySet<ToolName>,
  o: { readonly scoped: boolean; readonly listAtLeast?: number },
): string[] {
  const listAtLeast = o.listAtLeast ?? SLOT_LIST_MAX;
  const range = o.scoped ? "scoped" : "all";
  const I = INSTRUCTIONS;
  const of = (ls: readonly Text[]) =>
    ls.map((l) => compose(l, tools, { range })).filter((l) => l !== "" && l !== ".");
  const before = of([I.opening, I.glossary]);
  const rules = of([...I.rules, ...I.more]);
  const boards = of([I.boards]);
  const boardsShort = of([I.boardsShort]);
  const entries = I.routing.entries.filter((e) => shown(e, tools)).length;
  // The routing table as the contract package writes it (06-cli §3.4 item 3), its first k entries.
  const routing = (k: number) => {
    const p = routingParagraph(tools, { k });
    return p === undefined ? [] : [p];
  };
  const size = (ls: readonly string[]) => length(ls.join("\n")) + 1;
  const fits = (ls: readonly string[]) => size(ls) <= INSTRUCTIONS_MAX - listAtLeast;
  // Live boards in its short line first, before any routing entry is cut: the routing table helps
  // every choice of a tool, the whole paragraph only requests about boards. Then the routing table
  // from its last entry; the short line goes only once the whole routing table is gone; never a
  // rule (05 §9).
  const whole = [...before, ...routing(entries), ...rules, ...boards];
  if (fits(whole)) return whole;
  for (let k = entries; k > 0; k--) {
    const cut = [...before, ...routing(k), ...rules, ...boardsShort];
    if (fits(cut)) return cut;
  }
  return fits([...before, ...rules, ...boardsShort])
    ? [...before, ...rules, ...boardsShort]
    : [...before, ...rules];
}

/**
 * The whole of `instructions` for a credential with these tools and slots. The slot list is built
 * first, within its cap, and the paragraphs before it are given what it leaves (05 §9 «The slot
 * list» 3): with a few slots the routing table is kept whole where a full list would cut it, and
 * the routing table a user sees can shrink as slots are added.
 */
export function instructionsFor(
  tools: ReadonlySet<ToolName>,
  slots: readonly ListedSlot[],
  o: { readonly scoped: boolean },
): string {
  const list = slotList(slots, {
    scoped: o.scoped,
    schema: tools.has("slot_create") || tools.has("slot_change"),
  });
  return [...instructionsHead(tools, { ...o, listAtLeast: length(list) }), list].join("\n");
}
