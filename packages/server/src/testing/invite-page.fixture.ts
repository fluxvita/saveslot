// The page for accepting an invitation over real HTTP on the loopback, on a real control database,
// with a kind of access and a login of the tests' own: `invite-page.test.ts` and, in a browser,
// `packages/daemon/src/invite-page.browser.test.ts`. Fictional IDs and names.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type AccessKind,
  type IdentityProvider,
  type IdentityRequest,
  Invitations,
  initLocalAccounts,
  type UserId,
} from "@fluxvita/saveslot-service";
import { oauthTestBed } from "../../../service/src/oauth.fixture.ts";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { artifactInvitationPage } from "../oauth/invite-artifact.ts";
import { handleOAuth } from "../oauth/routes.ts";

const id = (p: string, c: string) => `${p}_${c.repeat(26)}`;
export const TENANT = id("tn", "1") as `tn_${string}`;
export const PEOPLE = {
  owner: id("u", "1") as UserId,
  ann: id("u", "2") as UserId,
  ben: id("u", "3") as UserId,
};
type Person = keyof typeof PEOPLE;

const listen = async (s: Server, host: string) => {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://${host}:${(s.address() as AddressInfo).port}`;
};

export async function inviteBed(dir: string) {
  const bed = await oauthTestBed({
    backend: testBackend(),
    dir,
    tenant: TENANT,
    user: PEOPLE.owner,
    now: new Date().toISOString(),
    external: "https://saveslot.example",
    fetchClient: async () => {
      throw new Error("no client document is fetched here");
    },
  });
  await initLocalAccounts(bed.control);
  for (const [name, user] of Object.entries(PEOPLE)) {
    await bed.control.write((tx) =>
      tx.query(
        "INSERT INTO accounts (id, name, password_hash, state) VALUES ($1, $2, 'x', 'active')",
        [user, name],
      ),
    );
  }
  /** Who has the access already, by the kind. */
  const has = new Set<UserId>();
  const kind = {
    kind: "artifact",
    control: {
      other: async (_: unknown, __: unknown, u: UserId) => (has.has(u) ? "r" : undefined),
    },
  } as unknown as AccessKind;
  const service = new Invitations(bed.control, { artifact: kind });

  /** What reading the Artifact's title fails with, when set; the title is its ID otherwise. */
  const read: { fails?: Error } = {};
  /** What each person's login gives as their name now. */
  const names: Record<Person, string> = { owner: "Olive", ann: "Ann <b>", ben: "Ben" };
  const begun: { returnTo: string; promptLogin: boolean }[] = [];
  let loginOrigin = "";
  const identity = {
    currentUser: async (req: IdentityRequest) => {
      const p = req.cookies.get("who") as Person | undefined;
      return p === undefined || PEOPLE[p] === undefined
        ? undefined
        : {
            user: PEOPLE[p],
            session: `session-${p}`,
            name: names[p],
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          };
    },
    beginLogin: async (_: unknown, returnTo: string, o?: { promptLogin?: boolean }) => {
      begun.push({ returnTo, promptLogin: o?.promptLogin === true });
      return {
        kind: "redirect",
        location: `${loginOrigin}/login?to=${encodeURIComponent(returnTo)}`,
        cookies: [{ name: "pending", value: "1", path: "/", maxAgeSeconds: 600, secure: false }],
      };
    },
    userState: async () => "active",
    endLogin: async () => [{ name: "who", value: "", path: "/", maxAgeSeconds: 0, secure: false }],
  } as unknown as IdentityProvider;

  /** The lines of the request log. */
  const log: Readonly<Record<string, string | number>>[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    // Where the login of this file sends the browser back to, with the person it signed in.
    if (url.pathname === "/signed-in") {
      res.writeHead(302, {
        "set-cookie": `who=${url.searchParams.get("as")}; Path=/; SameSite=Lax`,
        location: url.searchParams.get("to") ?? "/",
      });
      res.end();
      return;
    }
    handleOAuth(req, res, {
      deps: bed.deps,
      identity,
      remote: () => "192.0.2.7",
      now: () => new Date().toISOString(),
      log: (l) => log.push(l),
      warn: (event, f) => log.push({ event, ...f }),
      invitations: {
        service,
        kinds: {
          artifact: artifactInvitationPage(async (_, artifact) => {
            if (read.fails !== undefined) throw read.fails;
            return artifact;
          }),
        },
      },
    } as Parameters<typeof handleOAuth>[2]).then((handled) => {
      if (!handled) res.writeHead(404).end();
    });
  });
  const base = await listen(server, "127.0.0.1");
  // The login is another origin's, as an external login's page is.
  const login = createServer((req, res) => {
    const to = new URL(req.url ?? "/", "http://x").searchParams.get("to") ?? "/";
    const link = (p: Person) =>
      `<a href="${base}/signed-in?as=${p}&amp;to=${encodeURIComponent(to)}">${p}</a>`;
    res.writeHead(200, { "content-type": "text/html" }).end(`${link("ann")} ${link("ben")}`);
  });
  loginOrigin = await listen(login, "localhost");

  return {
    bed,
    base,
    service,
    names,
    read,
    begun,
    log,
    has,
    send: () =>
      service.send({
        tenant: TENANT,
        by: PEOPLE.owner,
        kind: "artifact",
        given: { artifact: "Recipes <i>" },
      }),
    reset: async () => {
      has.clear();
      delete read.fails;
      begun.length = 0;
      log.length = 0;
      Object.assign(names, { owner: "Olive", ann: "Ann <b>", ben: "Ben" });
      await bed.control.write((tx) =>
        tx.exec(
          "DELETE FROM invitations; DELETE FROM principal_names; UPDATE tenants SET state = 'active', name = NULL",
        ),
      );
    },
    close: async () => {
      for (const s of [server, login]) {
        s.closeAllConnections();
        await new Promise<void>((r) => s.close(() => r()));
      }
      await bed.close();
    },
  };
}
