// The web viewer's short-lived tokens as local authentication takes them (13-web-viewer/03-local-
// access §3): no longer than the user session their code was issued to, and refused once the user
// is disabled, as the user session is.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { localCallers } from "./callers.ts";
import { Credentials } from "./credentials.ts";
import { type HomeLock, initLocalHome } from "./local-init.ts";
import { closeLocalTenant, type LocalTenant, openLocalTenant } from "./local-tenant.ts";
import { LocalWebSessions } from "./local-web-sessions.ts";

const T = 120_000;
const NOW = "2026-11-22T09:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-local-web-callers-"));
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };
let tenant: LocalTenant;
let credentials: Credentials;

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend: testBackend(), lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend: testBackend() });
  if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
  tenant = r.tenant;
  credentials = await Credentials.load(home);
}, T);
afterAll(async () => {
  if (tenant !== undefined) await closeLocalTenant(tenant);
  rmSync(root, { recursive: true, force: true });
}, T);

const callers = (sessions: LocalWebSessions) =>
  localCallers({
    tenant: () => tenant,
    credentials,
    web: { sessions, now: () => NOW, name: (u) => u },
  });
/** A token from a code issued to the user session as it is now. */
const tokenOf = (sessions: LocalWebSessions) =>
  sessions.redeem(sessions.issueCode(NOW, credentials.sessionHash).code, NOW).token;
const outcome = async (sessions: LocalWebSessions, token: string) => {
  const r = await callers(sessions).resolveWeb?.(token);
  if (r === undefined) throw new Error("no resolveWeb");
  return "principal" in r ? r.principal.kind : r.reason;
};

describe("local short-lived tokens", () => {
  it(
    "serve while the user session that asked for them is the one there is; once it is replaced, refused",
    async () => {
      const sessions = new LocalWebSessions();
      const token = tokenOf(sessions);
      expect(await outcome(sessions, token)).toBe("user");
      const was = credentials.sessionHash;
      credentials.setSession("f".repeat(64));
      try {
        expect(await outcome(sessions, token)).toBe("invalid");
      } finally {
        credentials.setSession(was);
      }
      expect(await outcome(sessions, token)).toBe("user");
    },
    T,
  );

  it(
    "refused once the user is disabled, as the user session is",
    async () => {
      const sessions = new LocalWebSessions();
      const token = tokenOf(sessions);
      expect(await outcome(sessions, token)).toBe("user");
      const set = (state: string) =>
        tenant.store.write((tx) =>
          tx.query("UPDATE principals SET state = $2 WHERE id = $1", [tenant.user, state]),
        );
      await set("disabled");
      try {
        expect(await outcome(sessions, token)).toBe("invalid");
      } finally {
        await set("active");
      }
      expect(await outcome(sessions, token)).toBe("user");
    },
    T,
  );
});
