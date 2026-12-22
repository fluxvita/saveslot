// What the service log records of a deletion due that was not carried out (02-architecture §11
// «Service log»; §7 «Physical erasure on time»): `deletion_overdue` with the tenant, the deletion ID
// and the reason code; for a whole slot's deletion whose tables were not dropped within their wait
// (`drop_waited`, 02-architecture «Dropping a table waits a bounded time»), `tenant_drop_waited`
// too. For every place a deletion is deferred: a due run (both modes, on opening and by the timer
// or scan) and an immediate whole slot's deletion whose execution was deferred.

/** The service log's lines for deletion `deletion` deferred for `reason`, in order. */
export function deletionDeferredLines(o: {
  readonly tenant?: string;
  readonly deletion: string;
  readonly reason: string;
  /** With `error`: the incident of the `internal` line the error was logged with. */
  readonly incident?: string;
}): { readonly event: string; readonly fields: Readonly<Record<string, string>> }[] {
  const tenant = o.tenant !== undefined ? { tenant: o.tenant } : {};
  const incident = o.incident !== undefined ? { incident: o.incident } : {};
  return [
    {
      event: "deletion_overdue",
      fields: { ...tenant, deletion: o.deletion, reason: o.reason, ...incident },
    },
    ...(o.reason === "drop_waited"
      ? [{ event: "tenant_drop_waited", fields: { ...tenant, deletion: o.deletion } }]
      : []),
  ];
}
