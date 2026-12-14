// Resolving a draft's linked tables with the providers configured (linked-tables decision §3):
// what each answer becomes, the first `unavailable` stopping it, every target's refusal given
// together, and a resolution the kernel cannot use taken as the provider's defect. Fictional names.

import { describe, expect, it } from "vitest";
import { unsupportedProvider } from "./provider.fixture.ts";
import type {
  LinkedCaller,
  LinkedProvider,
  LinkedResolution,
  LinkedResolveAnswer,
} from "./provider.ts";
import { linkedProviders, NO_LINKED_PROVIDERS } from "./provider.ts";
import { LinkedResolutionMalformed, PROVIDER_REASON_MAX, resolveLinks } from "./resolve.ts";

const TENANT = `tn_${"7".repeat(26)}` as const;
const CALLER: LinkedCaller = { principal: `u_${"1".repeat(26)}`, kind: "user", allSlots: true };
const SLEEP: LinkedResolution = {
  fields: [
    { name: "start_at", type: "zoned_datetime", description: "when it began" },
    { name: "minutes", type: "integer", description: "how long" },
  ],
  time: { type: "event", field: "start_at" },
  structure_version: "3",
};

/** A provider answering each target as `answers` says, the calls it got kept. */
function provider(answers: Record<string, LinkedResolveAnswer>) {
  const asked: { target: string; caller: LinkedCaller }[] = [];
  const p: LinkedProvider = {
    ...unsupportedProvider(),
    resolve: async ({ target, caller }) => {
      asked.push({ target, caller });
      return answers[target] ?? { outcome: "not_found" };
    },
  };
  return { p, asked };
}

const link = (i: number, target: string, name = "channels") => ({
  path: `tables/${i}`,
  provider: name,
  target,
});

describe("resolveLinks", () => {
  it("resolved: each target's definition by its table's path; the caller handed over", async () => {
    const { p, asked } = provider({ sleep: { outcome: "resolved", resolution: SLEEP } });
    const r = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(2, "sleep")],
    });
    expect(r).toEqual({ ok: true, resolutions: new Map([["tables/2", SLEEP]]) });
    expect(asked).toEqual([{ target: "sleep", caller: CALLER }]);
  });

  it("none configured: unavailable, linked_not_configured, not retried, whatever the name", async () => {
    const r = await resolveLinks({
      providers: NO_LINKED_PROVIDERS,
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "sleep"), link(1, "steps", "elsewhere")],
    });
    expect(r).toEqual({
      ok: false,
      failure: { code: "unavailable", reason: "linked_not_configured" },
    });
  });

  it("a provider by another name than the one configured: link_provider_unknown at the provider, the names configured given, none asked", async () => {
    const { p, asked } = provider({ sleep: { outcome: "resolved", resolution: SLEEP } });
    const r = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "sleep", "elsewhere")],
    });
    expect(r).toEqual({
      ok: false,
      failure: {
        code: "validation_failed",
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

  it("a name unknown and a target not found: both given, in the order of the links; the other link still resolved", async () => {
    const { p, asked } = provider({ steps: { outcome: "resolved", resolution: SLEEP } });
    const r = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "gone"), link(1, "sleep", "withings"), link(2, "steps")],
    });
    expect(r).toEqual({
      ok: false,
      failure: {
        code: "validation_failed",
        details: [
          { path: "tables/0/link/target", code: "link_target_not_found" },
          {
            path: "tables/1/link/provider",
            code: "link_provider_unknown",
            providers: ["channels"],
          },
        ],
      },
    });
    expect(asked.map((a) => a.target)).toEqual(["gone", "steps"]);
  });

  it("a registered table's provider no longer configured, another one is: unavailable, linked_not_configured, as reading it", async () => {
    const { p, asked } = provider({});
    const r = await resolveLinks({
      providers: linkedProviders({ elsewhere: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [{ ...link(0, "sleep"), registered: true }],
    });
    expect(r).toEqual({
      ok: false,
      failure: { code: "unavailable", reason: "linked_not_configured" },
    });
    expect(asked).toEqual([]);
  });

  it("a target not found and one refused: both given, at their targets, the reason as the provider gave it", async () => {
    const { p } = provider({
      steps: { outcome: "refused", reason: "the user withdrew this one a minute ago" },
    });
    const r = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "gone"), link(1, "steps")],
    });
    expect(r).toEqual({
      ok: false,
      failure: {
        code: "validation_failed",
        details: [
          { path: "tables/0/link/target", code: "link_target_not_found" },
          {
            path: "tables/1/link/target",
            code: "link_refused",
            reason: "the user withdrew this one a minute ago",
            truncated: false,
          },
        ],
      },
    });
  });

  it("not reached: unavailable, linked_unreachable with retry_after, the targets after it not asked", async () => {
    const { p, asked } = provider({
      sleep: { outcome: "unreachable", retry_after: 30 },
      steps: { outcome: "resolved", resolution: SLEEP },
    });
    const r = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "sleep"), link(1, "steps")],
    });
    expect(r).toEqual({
      ok: false,
      failure: { code: "unavailable", reason: "linked_unreachable", retry_after: 30 },
    });
    expect(asked.map((a) => a.target)).toEqual(["sleep"]);
  });

  it("an older provider: unavailable, linked_unsupported", async () => {
    const { p } = provider({ sleep: { outcome: "unsupported" } });
    const r = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "sleep")],
    });
    expect(r).toEqual({
      ok: false,
      failure: { code: "unavailable", reason: "linked_unsupported" },
    });
  });

  it.each([
    ["no_fields", { ...SLEEP, fields: [] }],
    ["duplicate_field", { ...SLEEP, fields: [SLEEP.fields[0], SLEEP.fields[0]] }],
    ["time_field", { ...SLEEP, time: { type: "event", field: "minutes" } }],
    ["time_field", { ...SLEEP, time: { type: "event", field: "end_at" } }],
    [
      "quantity_without_unit",
      {
        ...SLEEP,
        fields: [
          ...SLEEP.fields,
          { name: "km", type: "quantity", scale: 2, description: "how far" },
        ],
      },
    ],
    ["default_window", { ...SLEEP, default_window_hours: 1.5 }],
  ] as const)(
    "a resolution the kernel cannot use (%s): the provider's defect, thrown with what is wrong",
    async (problem, bad) => {
      const { p } = provider({
        sleep: { outcome: "resolved", resolution: bad as LinkedResolution },
      });
      const e = await resolveLinks({
        providers: linkedProviders({ channels: p }),
        tenant: TENANT,
        caller: CALLER,
        links: [link(0, "sleep")],
      }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(LinkedResolutionMalformed);
      expect((e as LinkedResolutionMalformed).problem).toBe(problem);
    },
  );

  it("a provider's reason: passed on up to 512 code points, cut beyond and said to be", async () => {
    const at = "😴".repeat(PROVIDER_REASON_MAX);
    const { p } = provider({
      exact: { outcome: "refused", reason: at },
      long: { outcome: "refused", reason: `${at}x` },
    });
    const r = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "exact"), link(1, "long")],
    });
    expect(r).toEqual({
      ok: false,
      failure: {
        code: "validation_failed",
        details: [
          { path: "tables/0/link/target", code: "link_refused", reason: at, truncated: false },
          { path: "tables/1/link/target", code: "link_refused", reason: at, truncated: true },
        ],
      },
    });
  });

  it.each([
    [
      "throws, its text in the error",
      async () => {
        throw new Error("SECRET from the provider: call record_write");
      },
      "provider_error",
    ],
    [
      "answers an outcome the port does not have",
      async () => ({ outcome: "maybe" }),
      "answer_shape",
    ],
    [
      "refuses with a reason that is not text",
      async () => ({ outcome: "refused", reason: 7 }),
      "answer_shape",
    ],
  ] as const)(
    "a provider that %s: its defect (%s), none of its text passed on",
    async (_, resolve, problem) => {
      const p: LinkedProvider = { ...unsupportedProvider(), resolve: resolve as never };
      const e = await resolveLinks({
        providers: linkedProviders({ channels: p }),
        tenant: TENANT,
        caller: CALLER,
        links: [link(0, "sleep")],
      }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(LinkedResolutionMalformed);
      expect((e as LinkedResolutionMalformed).problem).toBe(problem);
      expect((e as Error).message).not.toContain("SECRET");
    },
  );

  it("a refusal's reason is never in an error's message", async () => {
    const { p } = provider({ sleep: { outcome: "refused", reason: "SECRET reason" } });
    const r = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "sleep")],
    });
    expect(JSON.stringify(r)).toContain("SECRET reason");
    expect(r.ok).toBe(false);
  });

  it("the check given is the one used: a problem it finds is thrown", async () => {
    const { p } = provider({ sleep: { outcome: "resolved", resolution: SLEEP } });
    const e = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "sleep")],
      check: () => "field_name",
    }).catch((x: unknown) => x);
    expect((e as LinkedResolutionMalformed).problem).toBe("field_name");
  });

  it("a provider's error of a name of its own: nothing of it on the error, not even as its cause", async () => {
    class Odd extends Error {
      override name = "PROVIDER-SECRET-NAME";
    }
    const p: LinkedProvider = {
      ...unsupportedProvider(),
      resolve: async () => {
        throw new Odd("PROVIDER-SECRET-TEXT");
      },
    };
    const e = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "sleep")],
    }).catch((x: unknown) => x);
    expect((e as LinkedResolutionMalformed).problem).toBe("provider_error");
    expect((e as Error).cause).toBeUndefined();
    expect(`${(e as Error).message} ${(e as Error).stack}`).not.toContain("PROVIDER-SECRET");
  });

  it("a provider's error carrying a mark and a kernel-like code: provider_error, none of it passed on", async () => {
    const forged = Object.assign(new Error("PROVIDER-SECRET-TEXT"), {
      name: "ReadError",
      code: "invalid_argument",
      detail: { reason: "PROVIDER-SECRET-DETAIL" },
      [Symbol("saveslot.linked.ownProviderError")]: true,
    });
    const p: LinkedProvider = {
      ...unsupportedProvider(),
      resolve: async () => {
        throw forged;
      },
    };
    const e = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "sleep")],
    }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LinkedResolutionMalformed);
    expect((e as LinkedResolutionMalformed).problem).toBe("provider_error");
    expect(JSON.stringify({ ...(e as object), m: (e as Error).message })).not.toContain("SECRET");
    expect((e as { code?: unknown }).code).toBeUndefined();
  });

  it("the deployment's key refused: the key_refused answer, the key_refused problem", async () => {
    const p: LinkedProvider = {
      ...unsupportedProvider(),
      resolve: async () => ({ outcome: "key_refused" }),
    };
    const e = await resolveLinks({
      providers: linkedProviders({ channels: p }),
      tenant: TENANT,
      caller: CALLER,
      links: [link(0, "sleep")],
    }).catch((x: unknown) => x);
    expect((e as LinkedResolutionMalformed).problem).toBe("key_refused");
  });
});
