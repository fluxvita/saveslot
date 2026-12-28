// What the page for accepting an invitation says of an Artifact (12-artifacts/06-sharing
// «1. How a share is made»), in English and in Chinese as the page's own texts (invite-texts.ts).

import { ContractError, TenantPoolError } from "@fluxvita/saveslot-service";
import type { InvitationPage } from "./invite-page.ts";

const EN = {
  label: "The page they invite you to see (its title)",
  notes: [
    "You will see live results, data recorded later included. The SQL and their other data are not shown to you.",
    "Each time you view it is recorded, and the person who invited you can see the records.",
  ],
  hasAlready: "You can already see this page.",
};
const ZH: typeof EN = {
  label: "对方邀请你看的页面（标题）",
  notes: [
    "你看到的是实时结果，以后记下的数据也会出现。你看不到 SQL，也看不到对方的其他数据。",
    "你每次查看都会留下记录，邀请你的人看得到这些记录。",
  ],
  hasAlready: "你已经能看到这个页面了。",
};

/** `titleOf`: the Artifact's title now, read from the tenant that sent the invitation. */
export const artifactInvitationPage = (
  titleOf: (tenant: string, artifact: string) => Promise<string>,
): InvitationPage => ({
  hasAlready: (lang) => (lang === "zh" ? ZH : EN).hasAlready,
  gives: async (i, lang) => {
    const w = lang === "zh" ? ZH : EN;
    try {
      const title = await titleOf(i.tenant, i.given["artifact"] as string);
      return { lines: [{ label: w.label, value: title }], notes: w.notes };
    } catch (e) {
      // Deleted since: the link is of no more use, as one withdrawn.
      if (e instanceof ContractError && e.code === "not_found") return "gone";
      if (e instanceof TenantPoolError || (e instanceof ContractError && e.code === "unavailable"))
        return "unavailable";
      throw e;
    }
  },
});
