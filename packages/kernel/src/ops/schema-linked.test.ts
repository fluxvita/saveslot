// The linked tables a schema draft adds or re-points (07-schema-evolution «Changes to linked tables»):
// which are resolved (added, or with another target than the slot has), the submitter's range,
// and how a failed resolution is given to the caller. Fictional names.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import type { LinkedProvider, LinkedResolution, LinkedResolveAnswer } from "../linked/index.ts";
import { linkedProviders, NO_LINKED_PROVIDERS } from "../linked/index.ts";
import { unsupportedProvider } from "../linked/provider.fixture.ts";
import { SchemaDraftError } from "./schema-common.ts";
import { callerOf, linksToResolve, resolveDraftLinks } from "./schema-linked.ts";

const TENANT = `tn_${"7".repeat(26)}` as const;
const USER = `u_${"1".repeat(26)}`;
const SLEEP: LinkedResolution = {
  fields: [{ name: "start_at", type: "zoned_datetime", description: "when it began" }],
  time: { type: "event", field: "start_at" },
  structure_version: "1",
};
/** A slot with a base table and a linked table `sleep` pointing to `channels` / `sleep-v1`. */
const current = {
  tables: [
    { id: "t1", name: "runs", kind: "base" },
    {
      id: "t2",
      name: "sleep",
      kind: "linked",
      link: { provider: "channels", target: "sleep-v1", structure_version: "1" },
    },
  ],
} as unknown as CompiledSchema;
const linked = (target: string, more: Record<string, unknown> = {}) => ({
  name: "sleep",
  kind: "linked",
  description: "nights",
  link: { provider: "channels", target },
  ...more,
});

describe("callerOf: who a provider is told asks (it gives a user session everything)", () => {
  it.each([
    [USER, "user"],
    [`ci_${"1".repeat(26)}`, "connection"],
    // Not the user: told as a connection, one of a kind this version does not know included.
    [`mb_${"1".repeat(26)}`, "connection"],
    ["system", "connection"],
  ])("%s: %s", (actor, kind) => {
    expect(callerOf(actor, { kind: "all" }).kind).toBe(kind);
  });
});

describe("linksToResolve", () => {
  it("a linked table added, and one re-pointed: resolved; one as the slot has it, by id or name: not", () => {
    const doc = {
      tables: [
        { name: "runs", kind: "base" },
        linked("sleep-v1", { id: "t2" }),
        linked("sleep-v1"),
        linked("sleep-v2", { id: "t2" }),
        linked("steps-v1", { name: "steps" }),
      ],
    };
    expect(linksToResolve(doc, current)).toEqual([
      // Re-pointed under the provider it has: its provider is the registered one.
      { path: "tables/3", provider: "channels", target: "sleep-v2", registered: true },
      { path: "tables/4", provider: "channels", target: "steps-v1" },
    ]);
  });

  it("a refresh keeps the provider registered; a re-point naming another provider is the draft's own", () => {
    const doc = {
      tables: [
        linked("sleep-v1", {
          id: "t2",
          link: { provider: "channels", target: "sleep-v1", refresh: true },
        }),
      ],
    };
    expect(linksToResolve(doc, current)).toEqual([
      { path: "tables/0", provider: "channels", target: "sleep-v1", registered: true },
    ]);
    const other = {
      tables: [
        linked("sleep-v1", { id: "t2", link: { provider: "withings", target: "sleep-v1" } }),
      ],
    };
    expect(linksToResolve(other, current)).toEqual([
      { path: "tables/0", provider: "withings", target: "sleep-v1" },
    ]);
  });

  it("a new slot: every linked table resolved; a link not of two strings left to the compiler", () => {
    const doc = {
      tables: [linked("sleep-v1"), { name: "x", kind: "linked", link: { provider: 1 } }],
    };
    expect(linksToResolve(doc, undefined)).toEqual([
      { path: "tables/0", provider: "channels", target: "sleep-v1" },
    ]);
  });
});

describe("resolveDraftLinks", () => {
  const asked: string[] = [];
  const provider = (answer: LinkedResolveAnswer): LinkedProvider => ({
    ...unsupportedProvider(),
    resolve: async ({ target }) => {
      asked.push(target);
      return answer;
    },
  });
  const run = (
    document: unknown,
    p: LinkedProvider | undefined,
    visibility: { kind: "all" } | { kind: "scoped"; slots: [] } = { kind: "all" },
  ) =>
    resolveDraftLinks({
      document,
      current,
      providers: p === undefined ? NO_LINKED_PROVIDERS : linkedProviders({ channels: p }),
      tenant: TENANT,
      actor: USER,
      visibility: visibility as never,
    });
  const errorOf = (p: Promise<unknown>) =>
    p.then(
      () => undefined,
      (e: unknown) => e,
    );

  it("nothing added or re-pointed: no provider asked, whatever the range", async () => {
    asked.length = 0;
    const r = await run(
      { tables: [linked("sleep-v1", { id: "t2" })] },
      provider({ outcome: "not_found" }),
      {
        kind: "scoped",
        slots: [],
      },
    );
    expect([r.size, asked]).toEqual([0, []]);
  });

  it("an add by a connection with a limited range: insufficient_scope, all_slots, the provider not asked", async () => {
    asked.length = 0;
    const e = await errorOf(
      run({ tables: [linked("steps-v1", { name: "steps" })] }, provider({ outcome: "not_found" }), {
        kind: "scoped",
        slots: [],
      }),
    );
    expect(e).toBeInstanceOf(SchemaDraftError);
    expect(e).toMatchObject({
      code: "insufficient_scope",
      detail: { required_scope: "all_slots" },
    });
    expect(asked).toEqual([]);
  });

  it.each([
    ["a link not of two strings", { name: "x", kind: "linked", link: { provider: 1 } }],
    ["no link at all", { name: "x", kind: "linked" }],
    [
      "a base table made linked",
      { id: "t1", name: "runs", kind: "linked", link: { provider: "channels", target: "runs-v1" } },
    ],
    [
      "refresh on one the slot has",
      linked("sleep-v1", {
        id: "t2",
        link: { provider: "channels", target: "sleep-v1", refresh: true },
      }),
    ],
  ])(
    "%s, by a connection with a limited range: insufficient_scope first, before the compiler's fault (07 «Who may add, drop or re-point»)",
    async (_, table) => {
      asked.length = 0;
      const e = await errorOf(
        run({ tables: [table] }, provider({ outcome: "not_found" }), { kind: "scoped", slots: [] }),
      );
      expect(e).toMatchObject({
        code: "insufficient_scope",
        detail: { required_scope: "all_slots" },
      });
      expect(asked).toEqual([]);
    },
  );

  it("resolved: by the table's path", async () => {
    const r = await run(
      { tables: [linked("steps-v1", { name: "steps" })] },
      provider({ outcome: "resolved", resolution: SLEEP }),
    );
    expect([...r]).toEqual([["tables/0", SLEEP]]);
  });

  it("not reached: unavailable, linked_unreachable with retry_after; none configured: linked_not_configured", async () => {
    const draft = { tables: [linked("steps-v1", { name: "steps" })] };
    expect(
      await errorOf(run(draft, provider({ outcome: "unreachable", retry_after: 20 }))),
    ).toMatchObject({
      code: "unavailable",
      detail: { reason: "linked_unreachable", retry_after: 20 },
    });
    const none = await errorOf(run(draft, undefined));
    expect(none).toMatchObject({
      code: "unavailable",
      detail: { reason: "linked_not_configured" },
    });
    expect((none as SchemaDraftError).detail).not.toHaveProperty("retry_after");
  });

  it("a provider by a name not configured: validation_failed, link_provider_unknown at the provider, with the names configured", async () => {
    asked.length = 0;
    const e = await errorOf(
      run(
        {
          tables: [
            linked("steps-v1", {
              name: "steps",
              link: { provider: "withings", target: "steps-v1" },
            }),
          ],
        },
        provider({ outcome: "resolved", resolution: SLEEP }),
      ),
    );
    expect(e).toMatchObject({
      code: "validation_failed",
      detail: {
        reason: "schema",
        details: [
          {
            path: "tables/0/link/provider",
            code: "link_provider_unknown",
            providers: ["channels"],
          },
        ],
      },
    });
    expect(asked).toEqual([]);
  });

  it("refused by the provider: validation_failed, link_refused at the target, with the provider's reason", async () => {
    const e = await errorOf(
      run(
        { tables: [{ name: "runs", kind: "base" }, linked("steps-v1", { name: "steps" })] },
        provider({ outcome: "refused", reason: "withdrawn a minute ago" }),
      ),
    );
    expect(e).toMatchObject({
      code: "validation_failed",
      detail: {
        reason: "schema",
        details: [
          {
            path: "tables/1/link/target",
            code: "link_refused",
            provider_reason: "withdrawn a minute ago",
          },
        ],
      },
    });
  });

  it("a provider's reason cut short: said so", async () => {
    const e = await errorOf(
      run(
        { tables: [linked("steps-v1", { name: "steps" })] },
        provider({ outcome: "refused", reason: "z".repeat(600) }),
      ),
    );
    expect((e as SchemaDraftError).detail["details"]).toEqual([
      {
        path: "tables/0/link/target",
        code: "link_refused",
        provider_reason: "z".repeat(512),
        provider_reason_truncated: true,
      },
    ]);
  });
});
