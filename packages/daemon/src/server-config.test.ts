// The server mode's configuration from the environment (06-cli §4.1 «Server mode configuration», §6.2).

import { describe, expect, it } from "vitest";
import {
  readServerConfig,
  SERVER_VARIABLES,
  ServerConfigInvalid,
  type ServerConfigProblem,
} from "./server-config.ts";

/** A password no output may hold. */
const SECRET = "pw-7f3a-must-not-show";

const GOOD = {
  SAVESLOT_CONTROL_DATABASE_URL: `postgres://saveslot:${SECRET}@db.internal:5433/saveslot_control`,
  SAVESLOT_CELL_DATABASE_URL: "postgresql://saveslot@db.internal/postgres?sslmode=require",
  SAVESLOT_PUBLIC_URL: "https://saveslot.example.com",
  SAVESLOT_HANDLE_KEY_FILE: "/run/secrets/saveslot-handle-key",
};

const HSTS_FORM = "not max-age=<seconds>, with includeSubDomains and preload after it if wanted";

function problems(env: Record<string, string | undefined>): readonly ServerConfigProblem[] {
  try {
    readServerConfig(env);
  } catch (e) {
    if (e instanceof ServerConfigInvalid) return e.problems;
    throw e;
  }
  throw new Error("the configuration was taken");
}

describe("the server mode's configuration", () => {
  it("the four required variables give the configuration; the rest take their defaults", () => {
    expect(readServerConfig(GOOD)).toEqual({
      control: {
        cell: { host: "db.internal", port: 5433, user: "saveslot", password: SECRET },
        database: "saveslot_control",
      },
      cell: {
        host: "db.internal",
        user: "saveslot",
        ssl: { rejectUnauthorized: false },
        maintenanceDatabase: "postgres",
      },
      cellName: "main",
      publicUrl: "https://saveslot.example.com",
      handleKeyFile: "/run/secrets/saveslot-handle-key",
      deletionGraceSeconds: 604800,
      listen: { host: "127.0.0.1", port: 8080 },
      trustedProxies: [],
      allowedOrigins: [],
      shutdown: { drainSeconds: 10, timeoutSeconds: 30 },
      tenants: { maxOpen: 50, idleSeconds: 300, readConnections: 10 },
      residueRewriteLimitMb: 64,
      appRole: "saveslot_app",
      sqlRole: "saveslot_sql",
      tenantRequestsMax: 16,
      activityWaits: { perConnection: 2, perUser: 4, max: 8, recheckMs: 2_000 },
    });
  });

  it("each required variable missing or empty is named, all of them at once, in the table's order", () => {
    expect(problems({})).toEqual(
      SERVER_VARIABLES.slice(0, 4).map((variable) => ({ kind: "missing", variable })),
    );
    expect(problems({ ...GOOD, SAVESLOT_PUBLIC_URL: "" })).toEqual([
      { kind: "missing", variable: "SAVESLOT_PUBLIC_URL" },
    ]);
  });

  it.each([
    ["SAVESLOT_CONTROL_DATABASE_URL", "mysql://saveslot@db/x", "not a postgres:// URL"],
    ["SAVESLOT_CONTROL_DATABASE_URL", "postgres://db.internal/x", "no user"],
    ["SAVESLOT_CONTROL_DATABASE_URL", "postgres://saveslot@db.internal/", "no database name"],
    [
      "SAVESLOT_CONTROL_DATABASE_URL",
      "postgres://saveslot@db.internal/x?sslrootcert=/a",
      "has a parameter other than sslmode",
    ],
    [
      "SAVESLOT_CELL_DATABASE_URL",
      "postgres://saveslot@db.internal/postgres?sslmode=prefer",
      "sslmode is not one of disable, require, verify-full",
    ],
    ["SAVESLOT_PUBLIC_URL", "ftp://saveslot.example.com", "not an https:// URL"],
    [
      "SAVESLOT_PUBLIC_URL",
      "http://saveslot.example.com",
      "http:// is taken on a loopback host only; give https://",
    ],
    [
      "SAVESLOT_PUBLIC_URL",
      "http://10.0.0.5:8080",
      "http:// is taken on a loopback host only; give https://",
    ],
    [
      "SAVESLOT_PUBLIC_URL",
      "https://saveslot.example.com/",
      "has a path, a trailing /, a query or a fragment: give the origin only",
    ],
    [
      "SAVESLOT_PUBLIC_URL",
      "https://saveslot.example.com/base",
      "has a path, a trailing /, a query or a fragment: give the origin only",
    ],
    ["SAVESLOT_HANDLE_KEY_FILE", "keys/handle", "not an absolute path"],
    ["SAVESLOT_LISTEN", "8080", "not <address>:<port>"],
    ["SAVESLOT_LISTEN", "localhost:8080", "the address is not an IP address"],
    ["SAVESLOT_LISTEN", "0.0.0.0:0", "the port is not 1 to 65535"],
    ["SAVESLOT_RATE_LIMIT", "-1", "not an integer of 0 or more"],
    ["SAVESLOT_RATE_BURST", "0", "not a positive integer"],
    ["SAVESLOT_TENANT_REQUESTS_MAX", "0", "not a positive integer"],
    ["SAVESLOT_TENANT_REQUESTS_MAX", "many", "not a positive integer"],
    ["SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION", "0", "not a positive integer"],
    ["SAVESLOT_ACTIVITY_WAITERS_PER_USER", "two", "not a positive integer"],
    ["SAVESLOT_ACTIVITY_WAITERS_MAX", "0", "not a positive integer"],
    ["SAVESLOT_ACTIVITY_RECHECK_SECONDS", "-1", "not an integer of 0 or more"],
    ["SAVESLOT_ACTIVITY_RECHECK_SECONDS", "1.5", "not an integer of 0 or more"],
    ["SAVESLOT_SHUTDOWN_DRAIN", "-1", "not an integer of 0 to 3600"],
    ["SAVESLOT_SHUTDOWN_DRAIN", "1.5", "not an integer of 0 to 3600"],
    ["SAVESLOT_SHUTDOWN_DRAIN", "10s", "not an integer of 0 to 3600"],
    ["SAVESLOT_SHUTDOWN_TIMEOUT", "3601", "not an integer of 0 to 3600"],
    ["SAVESLOT_TENANT_CONNECTIONS", "0", "not an integer of 1 to 10000"],
    ["SAVESLOT_TENANT_CONNECTIONS", "10001", "not an integer of 1 to 10000"],
    ["SAVESLOT_TENANT_READ_CONNECTIONS", "-1", "not an integer of 0 to 10000"],
    ["SAVESLOT_TENANT_READ_CONNECTIONS", "10001", "not an integer of 0 to 10000"],
    ["SAVESLOT_TENANT_IDLE", "0", "not an integer of 1 to 86400"],
    ["SAVESLOT_TENANT_IDLE", "5m", "not an integer of 1 to 86400"],
    ["SAVESLOT_RESIDUE_REWRITE_LIMIT_MB", "64MB", "not an integer of 0 to 1048576"],
    ["SAVESLOT_RESIDUE_REWRITE_LIMIT_MB", "1048577", "not an integer of 0 to 1048576"],
    ["SAVESLOT_APP_ROLE", "r".repeat(64), "a role name, at most 63 bytes"],
    ["SAVESLOT_APP_ROLE", "app\nrole", "a role name, at most 63 bytes"],
    ["SAVESLOT_TENANT_DELETION_GRACE", "1814401", "not an integer of 0 to 1814400"],
    ["SAVESLOT_TENANT_DELETION_GRACE", "7d", "not an integer of 0 to 1814400"],
    ["SAVESLOT_SETUP_URL", "saveslot.example.com/setup", "not a URL"],
    [
      "SAVESLOT_SETUP_URL",
      "http://saveslot.example.com/setup",
      "http:// is taken on a loopback host only; give https://",
    ],
    ["SAVESLOT_SETUP_URL", "https://saveslot.example.com/setup#top", "has a fragment"],
    ["SAVESLOT_WEB", "yes", "on or off"],
    ["SAVESLOT_VIEWER_URL", "https://app.example.com/view/", "ends with /"],
    [
      "SAVESLOT_VIEWER_URL",
      "https://app.example.com/view?tenant=a",
      "is not a plain base: protocol, host, port and path segments of letters, digits, . _ ~ - only; no query, fragment, user or percent escape",
    ],
    [
      "SAVESLOT_VIEWER_URL",
      "https://app.example.com/my%20view",
      "is not a plain base: protocol, host, port and path segments of letters, digits, . _ ~ - only; no query, fragment, user or percent escape",
    ],
    [
      "SAVESLOT_VIEWER_URL",
      "http://app.example.com/view",
      "http:// is taken on a loopback host only; give https://",
    ],
    [
      "SAVESLOT_ARTIFACT_URL",
      "https://app.example.com/artifacts/",
      "does not hold {id} exactly once",
    ],
    [
      "SAVESLOT_ARTIFACT_URL",
      "https://app.example.com/{id}/{id}",
      "does not hold {id} exactly once",
    ],
    [
      "SAVESLOT_ARTIFACT_URL",
      "http://app.example.com/{id}",
      "http:// is taken on a loopback host only; give https://",
    ],
    [
      "SAVESLOT_WEB_HOME_URL",
      "http://app.example.com/",
      "http:// is taken on a loopback host only; give https://",
    ],
    [
      "SAVESLOT_HOST_RETURN_URL",
      "http://app.example.com/",
      "http:// is taken on a loopback host only; give https://",
    ],
    [
      "SAVESLOT_WEB_HELP_URL",
      "http://help.example.com/",
      "http:// is taken on a loopback host only; give https://",
    ],
    // GOOD has the local accounts: whatever is given, "off" too.
    [
      "SAVESLOT_TRUST_VERIFIED_EMAIL",
      "off",
      "for the external login only (SAVESLOT_IDENTITY_*), which is not set",
    ],
    ["SAVESLOT_TRUST_VERIFIED_EMAIL", "yes", "on or off"],
    ["SAVESLOT_VERIFY_EMAIL_URL", "http://localhost/email", "not an https:// address"],
    ["SAVESLOT_RECENT_LOGIN_SECONDS", "3601", "more than 3600"],
    ["SAVESLOT_RECENT_LOGIN_SECONDS", "10m", "not an integer of 0 or more"],
    ["SAVESLOT_OAUTH_DCR", "yes", "on or off"],
    ["SAVESLOT_KNOWN_APPS", "apps.json", "not an absolute path"],
    ["SAVESLOT_OAUTH_DCR", "OFF", "on or off"],
    ["SAVESLOT_HSTS", "31536000", HSTS_FORM],
    ["SAVESLOT_HSTS", "max-age=", HSTS_FORM],
    ["SAVESLOT_HSTS", "max-age=1; includeSubDomains; includeSubDomains", HSTS_FORM],
    ["SAVESLOT_HSTS", "max-age=1; includeSubDomains; unknown", HSTS_FORM],
    ["SAVESLOT_HSTS", "includeSubDomains; max-age=1", HSTS_FORM],
    [
      "SAVESLOT_HIDDEN_SKILLS",
      "baby-care,,school-family",
      "not a comma-separated list of skill ids",
    ],
    ["SAVESLOT_HIDDEN_SKILLS", "Baby-Care", "not a comma-separated list of skill ids"],
    ["SAVESLOT_HIDDEN_SKILLS", "../baby-care", "not a comma-separated list of skill ids"],
  ] as const)("%s = %s: %s", (variable, value, what) => {
    expect(problems({ ...GOOD, [variable]: value })).toEqual([
      { kind: "malformed", variable, what },
    ]);
  });

  it("the provider of linked tables: both variables or neither; one names the other missing", () => {
    const linked = {
      SAVESLOT_LINKED_PROVIDER_URL: "http://channels.internal:8090/",
      SAVESLOT_LINKED_PROVIDER_KEY_FILE: "/run/secrets/channels-key",
    };
    expect(readServerConfig({ ...GOOD, ...linked }).linkedProvider).toEqual({
      url: "http://channels.internal:8090",
      keyFile: "/run/secrets/channels-key",
    });
    expect(readServerConfig(GOOD).linkedProvider).toBeUndefined();
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_LINKED_PROVIDER_URL: "  " }).linkedProvider,
    ).toBeUndefined();
    expect(
      problems({ ...GOOD, SAVESLOT_LINKED_PROVIDER_URL: linked.SAVESLOT_LINKED_PROVIDER_URL }),
    ).toEqual([{ kind: "missing", variable: "SAVESLOT_LINKED_PROVIDER_KEY_FILE" }]);
    expect(
      problems({ ...GOOD, ...linked, SAVESLOT_LINKED_PROVIDER_KEY_FILE: "keys/channels" }),
    ).toEqual([
      {
        kind: "malformed",
        variable: "SAVESLOT_LINKED_PROVIDER_KEY_FILE",
        what: "not an absolute path",
      },
    ]);
    for (const [url, what] of [
      ["ftp://channels.internal/", "not an http(s):// URL"],
      ["http://user:pw@channels.internal/", "has a user or password"],
      ["http://channels.internal/#x", "has a fragment"],
      ["https://channels.internal?x=1", "has a query"],
    ] as const) {
      expect(problems({ ...GOOD, ...linked, SAVESLOT_LINKED_PROVIDER_URL: url })).toEqual([
        { kind: "malformed", variable: "SAVESLOT_LINKED_PROVIDER_URL", what },
      ]);
    }
  });

  it("the external login: all three of its variables, or none; some of them names the others missing", () => {
    const external = {
      SAVESLOT_IDENTITY_ISSUER: "https://platform.example",
      SAVESLOT_IDENTITY_LOGIN_URL: "https://platform.example/login",
      SAVESLOT_IDENTITY_KEYS_FILE: "/run/secrets/platform-keys.json",
    };
    expect(readServerConfig({ ...GOOD, ...external }).identity).toEqual({
      issuer: "https://platform.example",
      loginUrl: "https://platform.example/login",
      keysFile: "/run/secrets/platform-keys.json",
    });
    expect(readServerConfig(GOOD).identity).toBeUndefined();
    expect(
      problems({ ...GOOD, SAVESLOT_IDENTITY_ISSUER: external.SAVESLOT_IDENTITY_ISSUER }),
    ).toEqual([
      { kind: "missing", variable: "SAVESLOT_IDENTITY_LOGIN_URL" },
      { kind: "missing", variable: "SAVESLOT_IDENTITY_KEYS_FILE" },
    ]);
    expect(problems({ ...GOOD, ...external, SAVESLOT_IDENTITY_LOGIN_URL: "" })).toEqual([
      { kind: "missing", variable: "SAVESLOT_IDENTITY_LOGIN_URL" },
    ]);
    // Spaces only are not set: alone, the local accounts; with the others, that one is missing.
    expect(readServerConfig({ ...GOOD, SAVESLOT_IDENTITY_ISSUER: "   " }).identity).toBeUndefined();
    expect(problems({ ...GOOD, ...external, SAVESLOT_IDENTITY_ISSUER: " \t " })).toEqual([
      { kind: "missing", variable: "SAVESLOT_IDENTITY_ISSUER" },
    ]);
    expect(
      problems({ ...GOOD, ...external, SAVESLOT_IDENTITY_KEYS_FILE: "keys/platform.json" }),
    ).toEqual([
      {
        kind: "malformed",
        variable: "SAVESLOT_IDENTITY_KEYS_FILE",
        what: "not an absolute path",
      },
    ]);
  });

  it("a problem never holds the value: a password in a URL that is refused does not show", () => {
    const found = problems({
      ...GOOD,
      SAVESLOT_CONTROL_DATABASE_URL: `postgres://saveslot:${SECRET}@db.internal/x?${SECRET}=1`,
      SAVESLOT_CELL_DATABASE_URL: `mysql://saveslot:${SECRET}@db.internal/postgres`,
    });
    expect(found.map((p) => p.variable)).toEqual([
      "SAVESLOT_CONTROL_DATABASE_URL",
      "SAVESLOT_CELL_DATABASE_URL",
    ]);
    expect(JSON.stringify(found)).not.toContain(SECRET);
  });

  it("listening on IPv6, trusted proxies, and rate limiting with its burst", () => {
    const c = readServerConfig({
      ...GOOD,
      SAVESLOT_LISTEN: "[::1]:9000",
      SAVESLOT_TRUSTED_PROXIES: " 127.0.0.1 , ::1",
      SAVESLOT_RATE_LIMIT: "120",
    });
    expect(c.listen).toEqual({ host: "::1", port: 9000 });
    expect(c.trustedProxies).toEqual(["127.0.0.1", "::1"]);
    // In the form requests' sources are compared in.
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_TRUSTED_PROXIES: "::FFFF:10.0.0.7,2001:DB8:0:0::1" })
        .trustedProxies,
    ).toEqual(["10.0.0.7", "2001:db8::1"]);
    expect(c.rateLimit).toEqual({ perMinute: 120, burst: 120 });
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_RATE_LIMIT: "60", SAVESLOT_RATE_BURST: "10" }),
    ).toMatchObject({ rateLimit: { perMinute: 60, burst: 10 } });
  });

  it("a tenant's requests in flight in a process: 16 unless set, on whether or not the rate limit is", () => {
    expect(readServerConfig(GOOD).tenantRequestsMax).toBe(16);
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_TENANT_REQUESTS_MAX: "40" }).tenantRequestsMax,
    ).toBe(40);
    expect(readServerConfig({ ...GOOD, SAVESLOT_TENANT_REQUESTS_MAX: "" }).tenantRequestsMax).toBe(
      16,
    );
  });

  it("the waiting long polls of activity: 2, 4, 8 and a check again every 2 seconds unless set; 0 turns the check off; their relations", () => {
    expect(readServerConfig(GOOD).activityWaits).toEqual({
      perConnection: 2,
      perUser: 4,
      max: 8,
      recheckMs: 2_000,
    });
    expect(
      readServerConfig({
        ...GOOD,
        SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION: "3",
        SAVESLOT_ACTIVITY_WAITERS_PER_USER: "2",
        SAVESLOT_ACTIVITY_WAITERS_MAX: "5",
        SAVESLOT_ACTIVITY_RECHECK_SECONDS: "0",
      }).activityWaits,
    ).toEqual({ perConnection: 3, perUser: 2, max: 5, recheckMs: 0 });
    // The user's sessions below the tenant's bound, a connection within the connections' share.
    expect(problems({ ...GOOD, SAVESLOT_ACTIVITY_WAITERS_PER_USER: "8" })).toEqual([
      {
        kind: "malformed",
        variable: "SAVESLOT_ACTIVITY_WAITERS_PER_USER",
        what: "not below SAVESLOT_ACTIVITY_WAITERS_MAX",
      },
    ]);
    expect(problems({ ...GOOD, SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION: "5" })).toEqual([
      {
        kind: "malformed",
        variable: "SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION",
        what: "above SAVESLOT_ACTIVITY_WAITERS_MAX less SAVESLOT_ACTIVITY_WAITERS_PER_USER",
      },
    ]);
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION: "4" }).activityWaits
        ?.perConnection,
    ).toBe(4);
    // One of them malformed: that alone is said, not a relation it breaks by its default.
    expect(
      problems({
        ...GOOD,
        SAVESLOT_ACTIVITY_WAITERS_MAX: "x",
        SAVESLOT_ACTIVITY_WAITERS_PER_USER: "10",
      }).map((p) => p.variable),
    ).toEqual(["SAVESLOT_ACTIVITY_WAITERS_MAX"]);
  });

  it("the shutdown's drain and timeout: seconds, 0 to 3600, 0 meaning no wait", () => {
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_SHUTDOWN_DRAIN: "0", SAVESLOT_SHUTDOWN_TIMEOUT: "3600" })
        .shutdown,
    ).toEqual({ drainSeconds: 0, timeoutSeconds: 3600 });
    expect(readServerConfig({ ...GOOD, SAVESLOT_SHUTDOWN_TIMEOUT: "0" }).shutdown).toEqual({
      drainSeconds: 10,
      timeoutSeconds: 0,
    });
  });

  it("dynamic client registration: on unless SAVESLOT_OAUTH_DCR is off", () => {
    expect(readServerConfig(GOOD).dynamicRegistrationOff).toBeUndefined();
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_OAUTH_DCR: "on" }).dynamicRegistrationOff,
    ).toBeUndefined();
    expect(readServerConfig({ ...GOOD, SAVESLOT_OAUTH_DCR: "off" }).dynamicRegistrationOff).toBe(
      true,
    );
  });

  it("SAVESLOT_HIDDEN_SKILLS: the ids a deployment hides, none when not set", () => {
    expect(readServerConfig(GOOD).hiddenSkills).toBeUndefined();
    expect(readServerConfig({ ...GOOD, SAVESLOT_HIDDEN_SKILLS: "" }).hiddenSkills).toBeUndefined();
    expect([
      ...(readServerConfig({ ...GOOD, SAVESLOT_HIDDEN_SKILLS: "baby-care, school-family" })
        .hiddenSkills ?? []),
    ]).toEqual(["baby-care", "school-family"]);
  });

  it("SAVESLOT_HSTS: sent on every response when set, with nothing sent while it is not", () => {
    expect(readServerConfig(GOOD).hsts).toBeUndefined();
    expect(readServerConfig({ ...GOOD, SAVESLOT_HSTS: "" }).hsts).toBeUndefined();
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_HSTS: "max-age=31536000; includeSubDomains" }).hsts,
    ).toBe("max-age=31536000; includeSubDomains");
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_HSTS: " max-age=0 ;PRELOAD;  includeSubDomains " }).hsts,
    ).toBe("max-age=0; PRELOAD; includeSubDomains");
  });

  it("SAVESLOT_HSTS on a public address that is http:// is refused: a browser does not take it from there", () => {
    expect(
      problems({
        ...GOOD,
        SAVESLOT_PUBLIC_URL: "http://127.0.0.1:8080",
        SAVESLOT_HSTS: "max-age=31536000",
      }),
    ).toEqual([
      {
        kind: "malformed",
        variable: "SAVESLOT_HSTS",
        what: "the public address is http://, which a browser does not take it from",
      },
    ]);
  });

  it("the open tenants: at most SAVESLOT_TENANT_CONNECTIONS at once, closed after SAVESLOT_TENANT_IDLE seconds unused", () => {
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_TENANT_CONNECTIONS: "200", SAVESLOT_TENANT_IDLE: "60" })
        .tenants,
    ).toEqual({ maxOpen: 200, idleSeconds: 60, readConnections: 10 });
  });

  it("read-only connections: at most SAVESLOT_TENANT_READ_CONNECTIONS in the process, 10 unset, 0 for none", () => {
    const of = (v: string) =>
      readServerConfig({ ...GOOD, SAVESLOT_TENANT_READ_CONNECTIONS: v }).tenants.readConnections;
    expect(readServerConfig(GOOD).tenants.readConnections).toBe(10);
    expect([of("0"), of("25"), of("10000")]).toEqual([0, 25, 10000]);
  });

  it("what the residue clean-up may rewrite at once: SAVESLOT_RESIDUE_REWRITE_LIMIT_MB, 64 unset, 0 for nothing", () => {
    const of = (v: string) =>
      readServerConfig({ ...GOOD, SAVESLOT_RESIDUE_REWRITE_LIMIT_MB: v }).residueRewriteLimitMb;
    expect(readServerConfig(GOOD).residueRewriteLimitMb).toBe(64);
    expect([of("0"), of("500")]).toEqual([0, 500]);
  });

  it("the application-layer role: SAVESLOT_APP_ROLE, saveslot_app by default", () => {
    expect(readServerConfig({ ...GOOD, SAVESLOT_APP_ROLE: "saveslot_app_staging" }).appRole).toBe(
      "saveslot_app_staging",
    );
    expect(readServerConfig(GOOD).appRole).toBe("saveslot_app");
  });

  it("the role restricted SQL runs as: SAVESLOT_SQL_ROLE, saveslot_sql by default, never the application layer's", () => {
    expect(readServerConfig({ ...GOOD, SAVESLOT_SQL_ROLE: "saveslot_sql_staging" }).sqlRole).toBe(
      "saveslot_sql_staging",
    );
    expect(readServerConfig(GOOD).sqlRole).toBe("saveslot_sql");
    for (const same of [
      { SAVESLOT_SQL_ROLE: "saveslot_app" },
      { SAVESLOT_APP_ROLE: "saveslot_sql" },
      { SAVESLOT_APP_ROLE: "one", SAVESLOT_SQL_ROLE: "one" },
    ])
      expect(problems({ ...GOOD, ...same })).toEqual([
        {
          kind: "malformed",
          variable: "SAVESLOT_SQL_ROLE",
          what: "another role than SAVESLOT_APP_ROLE",
        },
      ]);
    // Nor one of PostgreSQL's own.
    expect(problems({ ...GOOD, SAVESLOT_SQL_ROLE: "pg_read_all_data" })).toEqual([
      {
        kind: "malformed",
        variable: "SAVESLOT_SQL_ROLE",
        what: "a role name not beginning with pg_",
      },
    ]);
  });

  it("a whole tenant's deletion waits SAVESLOT_TENANT_DELETION_GRACE seconds, 7 days unset", () => {
    expect(readServerConfig(GOOD).deletionGraceSeconds).toBe(604800);
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_TENANT_DELETION_GRACE: "0" }).deletionGraceSeconds,
    ).toBe(0);
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_TENANT_DELETION_GRACE: "1814400" }).deletionGraceSeconds,
    ).toBe(1814400);
  });

  it("trusted proxies: single addresses and CIDR ranges, each in one written form", () => {
    expect(
      readServerConfig({
        ...GOOD,
        SAVESLOT_TRUSTED_PROXIES:
          " 10.0.0.0/8 , 192.0.2.7/32,2001:DB8::/32, 2001:db8:1::7/128,::ffff:198.51.100.0/120,3fff::/20",
      }).trustedProxies,
    ).toEqual([
      "10.0.0.0/8",
      "192.0.2.7",
      "2001:db8::/32",
      "2001:db8:1::7",
      "198.51.100.0/24",
      "3fff::/20",
    ]);
  });

  const NOT_ADDRESS = "is not an IP address or address/prefix (no port, zone or name)";
  const PREFIX = "has a prefix length that is not a decimal within 0-32 (IPv4) or 0-128 (IPv6)";
  const HOST_BITS = "has bits set past its prefix: write the range's first address";
  const EVERYTHING = "holds every address, so any client could write its own source";
  it.each([
    ["10.0.0.1,,10.0.0.2", "", NOT_ADDRESS],
    ["fe80::1%lo0", "fe80::1%lo0", NOT_ADDRESS],
    ["10.0.0.1:80", "10.0.0.1:80", NOT_ADDRESS],
    ["[::1]", "[::1]", NOT_ADDRESS],
    ["proxy.internal", "proxy.internal", NOT_ADDRESS],
    ["fe80::%en0/64", "fe80::%en0/64", NOT_ADDRESS],
    ["192.0.2.0 /24", "192.0.2.0 /24", NOT_ADDRESS],
    ["192.0.2.0/ 24", "192.0.2.0/ 24", PREFIX],
    ["192.0.2.0/33", "192.0.2.0/33", PREFIX],
    ["2001:db8::/129", "2001:db8::/129", PREFIX],
    ["192.0.2.0/-1", "192.0.2.0/-1", PREFIX],
    ["192.0.2.0/", "192.0.2.0/", PREFIX],
    ["192.0.2.0/08", "192.0.2.0/08", PREFIX],
    ["192.0.2.0/24/24", "192.0.2.0/24/24", PREFIX],
    ["192.0.2.0/+24", "192.0.2.0/+24", PREFIX],
    ["192.0.2.1/24", "192.0.2.1/24", HOST_BITS],
    ["2001:db8::1/64", "2001:db8::1/64", HOST_BITS],
    ["::ffff:192.0.2.0/88", "::ffff:192.0.2.0/88", HOST_BITS],
    ["0.0.0.0/0", "0.0.0.0/0", EVERYTHING],
    ["::/0", "::/0", EVERYTHING],
    ["::ffff:0:0/96", "::ffff:0:0/96", EVERYTHING],
    ["::/80", "::/80", EVERYTHING],
    ["::ff00:0:0/88", "::ff00:0:0/88", EVERYTHING],
    ["::fffe:0:0/95", "::fffe:0:0/95", EVERYTHING],
  ] as const)(
    "SAVESLOT_TRUSTED_PROXIES = %j: refused, naming the entry %j",
    (value, entry, why) => {
      expect(problems({ ...GOOD, SAVESLOT_TRUSTED_PROXIES: value })).toEqual([
        {
          kind: "malformed",
          variable: "SAVESLOT_TRUSTED_PROXIES",
          what: `the entry ${JSON.stringify(entry)} ${why}`,
        },
      ]);
    },
  );

  it("trusted proxies: every entry not taken is named, in order, the good ones not", () => {
    expect(problems({ ...GOOD, SAVESLOT_TRUSTED_PROXIES: "192.0.2.1/24, 10.0.0.1, ::/0" })).toEqual(
      [
        {
          kind: "malformed",
          variable: "SAVESLOT_TRUSTED_PROXIES",
          what: `the entry "192.0.2.1/24" ${HOST_BITS}; the entry "::/0" ${EVERYTHING}`,
        },
      ],
    );
  });

  it("allowed origins: comma-separated, each kept as written; spaces only is none", () => {
    expect(
      readServerConfig({
        ...GOOD,
        SAVESLOT_ALLOWED_ORIGINS: " https://app.example , http://localhost:5173,https://[::1]:8443",
      }).allowedOrigins,
    ).toEqual(["https://app.example", "http://localhost:5173", "https://[::1]:8443"]);
    expect(readServerConfig({ ...GOOD, SAVESLOT_ALLOWED_ORIGINS: "  " }).allowedOrigins).toEqual(
      [],
    );
  });

  it.each([
    ["https://app.example/", "https://app.example/"],
    ["https://app.example/console", "https://app.example/console"],
    ["https://app.example,", ""],
    ["https://app.example,,https://b.example", ""],
    ["https://App.example", "https://App.example"],
    ["https://app.example:443", "https://app.example:443"],
    ["https://app.example:0", "https://app.example:0"],
    ["https://app.example.", "https://app.example."],
    ["https://app.example?x=1", "https://app.example?x=1"],
    ["https://user@app.example", "https://user@app.example"],
    ["https://*.example", "https://*.example"],
    ["app.example", "app.example"],
    ["http://app.example", "http://app.example"],
    ["https://ok.example,null", "null"],
  ])("SAVESLOT_ALLOWED_ORIGINS = %j: refused, naming the entry %j", (value, entry) => {
    expect(problems({ ...GOOD, SAVESLOT_ALLOWED_ORIGINS: value })).toEqual([
      {
        kind: "malformed",
        variable: "SAVESLOT_ALLOWED_ORIGINS",
        what: `the entry ${JSON.stringify(entry)} is not an origin as a browser sends it: https://host[:port] in lower case, no default port, no path or trailing / (http:// on a loopback host only)`,
      },
    ]);
  });

  it("the setup page: absent by default, an https:// address with a path taken as written", () => {
    expect(readServerConfig(GOOD)).not.toHaveProperty("setupUrl");
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_SETUP_URL: "https://saveslot.example.com/setup" })
        .setupUrl,
    ).toBe("https://saveslot.example.com/setup");
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_SETUP_URL: "http://127.0.0.1:5191/setup" }).setupUrl,
    ).toBe("http://127.0.0.1:5191/setup");
  });

  it("the known apps: absent by default, an absolute path taken as written", () => {
    expect(readServerConfig(GOOD)).not.toHaveProperty("knownAppsFile");
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_KNOWN_APPS: "/etc/saveslot/known-apps.json" })
        .knownAppsFile,
    ).toBe("/etc/saveslot/known-apps.json");
  });

  it("rate limiting at 0 is off, and a burst then means nothing", () => {
    const c = readServerConfig({ ...GOOD, SAVESLOT_RATE_LIMIT: "0", SAVESLOT_RATE_BURST: "5" });
    expect(c).not.toHaveProperty("rateLimit");
  });

  it("a user and password written percent-encoded are taken decoded", () => {
    const c = readServerConfig({
      ...GOOD,
      SAVESLOT_CONTROL_DATABASE_URL: "postgres://save%40slot:p%2Fw%3A1@[::1]:5432/control",
    });
    expect(c.control).toEqual({
      cell: { host: "::1", port: 5432, user: "save@slot", password: "p/w:1" },
      database: "control",
    });
  });

  it.each([
    ["the user", "postgres://save%zz@db.internal/control"],
    ["the password", "postgres://saveslot:p%zz@db.internal/control"],
    ["the database name", "postgres://saveslot@db.internal/con%zz"],
  ])(
    "in %s, a percent sign that is not a percent-escape: refused, naming the variable",
    (_, url) => {
      expect(problems({ ...GOOD, SAVESLOT_CONTROL_DATABASE_URL: url })).toEqual([
        {
          kind: "malformed",
          variable: "SAVESLOT_CONTROL_DATABASE_URL",
          what: "has a % that is not a percent-escape",
        },
      ]);
    },
  );

  it.each([
    "http://127.0.0.1:8080",
    "http://127.8.9.10",
    "http://[::1]:8080",
    "http://localhost:8080",
  ])("%s: http:// on a loopback host is taken, for a local trial", (url) => {
    expect(readServerConfig({ ...GOOD, SAVESLOT_PUBLIC_URL: url }).publicUrl).toBe(url);
  });

  it("SAVESLOT_API_ALIASES (01-origins §1): host names with optional ports, normalised; none twice, none the service's or the viewer's host; checked with the viewer off", () => {
    const VIEW = { SAVESLOT_WEB: "on", SAVESLOT_WEB_ORIGIN: "https://view.example.com" };
    expect(readServerConfig(GOOD).apiAliases).toBeUndefined();
    expect(
      readServerConfig({
        ...GOOD,
        ...VIEW,
        SAVESLOT_API_ALIASES: "App.Example.com, app.example.com:8443,app2.example.com:443",
      }).apiAliases,
    ).toEqual(["app.example.com", "app.example.com:8443", "app2.example.com"]);
    // Kept without a trailing dot: a `Host` is matched with its own taken off.
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_API_ALIASES: "app.example.com.:8443" }).apiAliases,
    ).toEqual(["app.example.com:8443"]);
    const bad = (value: string, what: string, more: Record<string, string> = VIEW) =>
      expect(problems({ ...GOOD, ...more, SAVESLOT_API_ALIASES: value }), value).toEqual([
        { kind: "malformed", variable: "SAVESLOT_API_ALIASES", what },
      ]);
    const FORM =
      "not a comma-separated list of host names, each optionally with :port (no wildcard, no IP address)";
    // What a browser cannot send as a host name in `Host`, or names no one host: refused, never
    // taken as a wildcard or an address.
    for (const v of [
      "https://app.example.com",
      "app.example.com/kernel",
      "user@app.example.com",
      "app.example.com,",
      "app example.com",
      "app.example.com:99999",
      "app.example.com:0",
      "*",
      "*.example.com",
      "app!.example.com",
      "app$.example.com",
      "a..b",
      ".example.com",
      "-app.example.com",
      "app%2eexample.com",
      "127.0.0.1",
      "127.0.0.1:8080",
      "[::1]",
      "0x7f.1",
      "2130706433",
      "0x7f000001",
      "1.0x7f",
      "127.0.0.0x1",
      "1.2.3.0x4",
    ])
      bad(v, FORM);
    bad("app.example.com,APP.example.com", "an entry appears twice");
    bad("app.example.com,app.example.com.", "an entry appears twice");
    bad("app.example.com:443,app.example.com", "an entry appears twice");
    bad("saveslot.example.com:8443", "an entry is SAVESLOT_PUBLIC_URL's host");
    bad("saveslot.example.com.", "an entry is SAVESLOT_PUBLIC_URL's host");
    bad("view.example.com", "an entry is SAVESLOT_WEB_ORIGIN's host");
    // The viewer off: still checked for form and against the service's host, with no effect.
    bad("app.example.com/kernel", FORM, {});
    bad("saveslot.example.com", "an entry is SAVESLOT_PUBLIC_URL's host", {});
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_API_ALIASES: "view.example.com" }).apiAliases,
    ).toEqual(["view.example.com"]);
  });

  it("the web viewer: off by default, with nothing of it read; on, its origin required, on a host of its own", () => {
    const off = readServerConfig({ ...GOOD, SAVESLOT_WEB_ORIGIN: "not an origin" });
    expect(off.web).toBeUndefined();
    expect(problems({ ...GOOD, SAVESLOT_WEB: "on" })).toEqual([
      { kind: "missing", variable: "SAVESLOT_WEB_ORIGIN" },
    ]);
    const host = new URL(GOOD.SAVESLOT_PUBLIC_URL).host;
    expect(
      problems({ ...GOOD, SAVESLOT_WEB: "on", SAVESLOT_WEB_ORIGIN: `https://${host}` }),
    ).toEqual([
      {
        kind: "malformed",
        variable: "SAVESLOT_WEB_ORIGIN",
        what: "its host is SAVESLOT_PUBLIC_URL's: the viewer origin is a host of its own",
      },
    ]);
    expect(
      problems({
        ...GOOD,
        SAVESLOT_WEB: "on",
        SAVESLOT_WEB_ORIGIN: "https://view.example.com,https://other.example.com",
      }),
    ).toEqual([{ kind: "malformed", variable: "SAVESLOT_WEB_ORIGIN", what: "one origin" }]);
    // The same host on another port, or written with a trailing dot: the same host name.
    for (const [pub, origin] of [
      ["https://saveslot.example.com", "https://saveslot.example.com:8443"],
      ["https://saveslot.example.com.", "https://saveslot.example.com"],
    ]) {
      expect(
        problems({
          ...GOOD,
          SAVESLOT_PUBLIC_URL: pub,
          SAVESLOT_WEB: "on",
          SAVESLOT_WEB_ORIGIN: origin,
        }),
        `${pub} ${origin}`,
      ).toEqual([
        {
          kind: "malformed",
          variable: "SAVESLOT_WEB_ORIGIN",
          what: "its host is SAVESLOT_PUBLIC_URL's: the viewer origin is a host of its own",
        },
      ]);
    }
    // Not an origin: said without its value.
    const bad = problems({
      ...GOOD,
      SAVESLOT_WEB: "on",
      SAVESLOT_WEB_ORIGIN: "https://view.example.com/secret-path",
    });
    expect(bad).toHaveLength(1);
    expect(JSON.stringify(bad)).not.toContain("secret-path");
    const on = readServerConfig({
      ...GOOD,
      SAVESLOT_WEB: "on",
      SAVESLOT_WEB_ORIGIN: "https://view.example.com",
      SAVESLOT_WEB_HELP_URL: "https://help.example.com/viewer",
      SAVESLOT_WEB_HOME_URL: "https://app.example.com/",
      SAVESLOT_ARTIFACT_URL: "https://app.example.com/artifacts/{id}",
    });
    expect(on.web).toEqual({
      origin: "https://view.example.com",
      helpUrl: "https://help.example.com/viewer",
      homeUrl: "https://app.example.com/",
    });
    expect(on.artifactUrl).toBe("https://app.example.com/artifacts/{id}");
    expect(on.hostReturnUrl).toBeUndefined();
    for (const [given, seconds] of [
      ["0", 0],
      ["3600", 3600],
    ] as const)
      expect(
        readServerConfig({ ...GOOD, SAVESLOT_RECENT_LOGIN_SECONDS: given }).recentLoginSeconds,
      ).toBe(seconds);
    // Of the deployer's front end, so with the viewer off as well.
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_HOST_RETURN_URL: "https://app.example.com/agents" })
        .hostReturnUrl,
    ).toBe("https://app.example.com/agents");
    // A front end that routes by the fragment.
    expect(
      readServerConfig({
        ...GOOD,
        SAVESLOT_ARTIFACT_URL: "https://app.example.com/#/artifacts/{id}",
      }).artifactUrl,
    ).toBe("https://app.example.com/#/artifacts/{id}");
    const external = {
      ...GOOD,
      SAVESLOT_IDENTITY_ISSUER: "https://idp.example",
      SAVESLOT_IDENTITY_LOGIN_URL: "https://idp.example/login",
      SAVESLOT_IDENTITY_KEYS_FILE: "/etc/saveslot/idp.json",
      SAVESLOT_VERIFY_EMAIL_URL: "https://idp.example/email",
    };
    expect(readServerConfig(external).trustVerifiedEmail).toBeUndefined();
    expect(readServerConfig({ ...external, SAVESLOT_TRUST_VERIFIED_EMAIL: "on" })).toMatchObject({
      trustVerifiedEmail: true,
      verifyEmailUrl: "https://idp.example/email",
    });
    // The base of a receipt's link, kept as written.
    expect(
      readServerConfig({ ...GOOD, SAVESLOT_VIEWER_URL: "https://app.example.com/view" }).viewerUrl,
    ).toBe("https://app.example.com/view");
  });
});
