// The channel management operations (linked-tables decision §4; 04-contract «Administrative operations», its
// rows `channels.list` and `channels.tables`): the account's channels, and a channel's tables with the `target` to add each
// as a linked table, from the provider of linked tables. They manage, they read no data. A user
// session or a connection whose range is every slot, with saveslot.read: a connection with a
// limited range is refused (`insufficient_scope`, `all_slots`), as it is refused adding a linked
// table. No provider configured, not reached, too old: `unavailable` with the linked reasons.

import {
  callerOf,
  type LinkedChannelTable,
  type LinkedProvider,
  LinkedResolutionMalformed,
  type OpsContext,
  registeredLinkedTables,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import type { ServedTenant } from "./callers.ts";
import { ContractError } from "./contract-error.ts";

/** The provider the channels are managed by: the one named `channels`, as linked tables name it. */
export const CHANNELS_PROVIDER = "channels";
const PROVIDER = CHANNELS_PROVIDER;

function providerOf(t: ServedTenant, ctx: OpsContext): LinkedProvider {
  if (ctx.visibility.kind !== "all")
    throw new ContractError("insufficient_scope", "channels need every slot in range", {
      required_scope: "all_slots",
    });
  const p = t.linked?.(PROVIDER);
  if (p === undefined)
    throw new ContractError("unavailable", "no provider of linked tables is configured", {
      reason: "linked_not_configured",
    });
  return p;
}

/**
 * A call of the provider's: anything it throws is its defect, and nothing of it travels on (02
 * «What a provider gives back that the kernel cannot use»): `provider_error`, with the kernel's fixed message.
 */
async function asked<A>(call: () => Promise<A>): Promise<A> {
  try {
    return await call();
  } catch {
    throw new LinkedResolutionMalformed("provider_error");
  }
}

/** The port's answer that is not a result, as the contract's error. */
function refusal(
  a:
    | { readonly outcome: "unreachable"; readonly retry_after: number }
    | { readonly outcome: "unsupported" }
    | { readonly outcome: "key_refused" }
    | { readonly outcome: "answer_shape" },
): never {
  // The deployment's key refused, or an answer not of the interface's shape: the deployment's or
  // the provider's defect, `internal` with the problem in the service log (02 «The credential between the services»).
  if (a.outcome === "key_refused" || a.outcome === "answer_shape")
    throw new LinkedResolutionMalformed(a.outcome);
  if (a.outcome === "unreachable")
    throw new ContractError("unavailable", "the provider of linked tables was not reached", {
      reason: "linked_unreachable",
      retry_after: a.retry_after,
    });
  throw new ContractError("unavailable", "the provider of linked tables does not support this", {
    reason: "linked_unsupported",
  });
}

const PARAMS_LIST: ReadonlySet<string> = new Set([]);
const PARAMS_TABLES: ReadonlySet<string> = new Set(["channel"]);

function keysOnly(params: unknown, allowed: ReadonlySet<string>): Record<string, unknown> {
  if (typeof params !== "object" || params === null || Array.isArray(params))
    throw new ContractError("invalid_argument", "malformed", { reason: "malformed", param: "" });
  for (const k of Object.keys(params))
    if (!allowed.has(k))
      throw new ContractError("invalid_argument", "malformed", { reason: "malformed", param: k });
  return params as Record<string, unknown>;
}

export async function channelsList(t: ServedTenant, ctx: OpsContext, params: unknown) {
  keysOnly(params, PARAMS_LIST);
  const p = providerOf(t, ctx);
  const a = await asked(() =>
    p.channels({ tenant: t.tenant, caller: callerOf(ctx.actor, ctx.visibility) }),
  );
  if (a.outcome !== "channels") refusal(a);
  return { channels: a.channels };
}

/** A channel's table, with the linked tables of the caller's slots that point to it. */
function tableOut(
  x: LinkedChannelTable,
  registered: Awaited<ReturnType<typeof registeredLinkedTables>>,
) {
  return {
    ...x,
    // Ready made: a draft's linked table copies it as its `link` (04-contract «Administrative operations»).
    link: { provider: PROVIDER, target: x.target },
    registered: registered
      .filter((r) => r.provider === PROVIDER && r.target === x.target)
      .map((r) => ({
        slot: r.slot,
        table: r.table,
        structure_version: r.structure_version,
        // The source's structure is newer than when it was registered: link.refresh takes it.
        ...(r.structure_version !== x.structure_version ? { newer: true as const } : {}),
      })),
  };
}

export async function channelsTables(
  t: ServedTenant & { readonly store: TenantStore },
  ctx: OpsContext,
  params: unknown,
) {
  const given = keysOnly(params, PARAMS_TABLES);
  const channel = given["channel"];
  if (channel === undefined)
    throw new ContractError("invalid_argument", "missing", { reason: "missing", param: "channel" });
  if (typeof channel !== "string" || channel === "")
    throw new ContractError("invalid_argument", "malformed", {
      reason: "malformed",
      param: "channel",
    });
  const p = providerOf(t, ctx);
  const a = await asked(() =>
    p.channelTables({
      tenant: t.tenant,
      channel,
      caller: callerOf(ctx.actor, ctx.visibility),
    }),
  );
  if (a.outcome === "not_found")
    throw new ContractError("not_found", "no such channel", {
      reason: "channel",
      param: "channel",
    });
  if (a.outcome !== "tables") refusal(a);
  const registered = await registeredLinkedTables(t.store, ctx);
  return { channel, tables: a.tables.map((x) => tableOut(x, registered)) };
}
